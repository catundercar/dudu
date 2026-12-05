# GitHub Pages builds from docs/. Keep copies of out-of-tree articles and the
# native Jekyll path filter in sync with the reviewed catalog.
require "pathname"
require "yaml"
require "json"
require "fileutils"

root = Pathname.new(__dir__).parent
docs = root / "docs"
catalog = YAML.safe_load_file(docs / "_data/chapters.yml").flat_map { |group| group.fetch("chapters") }
check = ARGV == ["--check"]
abort "Usage: ruby scripts/sync_pages.rb [--check]" unless check || ARGV.empty?

def sync(path, bytes, check)
  return if path.file? && path.binread == bytes.b
  abort "Stale Pages source: #{path.basename}" if check
  FileUtils.mkdir_p(path.dirname)
  path.binwrite(bytes)
end

mirrors = catalog.select { |chapter| chapter.fetch("path").start_with?("reference/") }
expected = mirrors.map { |chapter| docs / chapter.fetch("path") }
extra = (docs / "reference").glob("**/*.md") - expected
abort "Unlisted Pages copy: #{extra.first.basename}" unless extra.empty?
mirrors.each do |chapter|
  source = root / chapter.fetch("source")
  content = source.read
  # Skill descriptors belong to the agent loader, not the article body.
  content = content.sub(/\A---\r?\n.*?\r?\n---\r?\n/m, "") if source.basename.to_s == "SKILL.md"
  sync(docs / chapter["path"], content, check)
end

# Unlike include, Jekyll 3 evaluates exclude against the full source path.
# Compile the complement of the finite catalog into stock File.fnmatch globs:
# a name is rejected at its first differing character, on an invalid ending,
# or when it continues beyond a complete leaf. Directory ancestors are valid.
def exclude_globs(paths)
  paths = paths.flat_map { |p| Pathname.new(p).ascend.map(&:to_s) }.uniq.sort
  unless paths.all? { |p| p.match?(%r{\A[a-zA-Z0-9_./-]+\z}) && !p.split("/").include?("..") && !p.start_with?("/") }
    abort "Unsupported public path"
  end
  allowed = paths.to_h { |p| [p, true] }
  children = Hash.new { |hash, key| hash[key] = [] }
  paths.each do |path|
    path.size.times { |i| children[path[0, i]] << path[i] }
    children[path]
  end

  # Many branches share the same invalid suffix. Shorten a rule only when
  # the broader glob still excludes zero registered paths (including dirs).
  deny = lambda do |prefix, tail|
    (0..prefix.size).each do |n|
      glob = "*" + prefix[prefix.size - n, n] + tail
      return glob unless paths.any? { |p| File.fnmatch?(glob, p) }
    end
    prefix + tail
  end
  globs = []
  children.each do |prefix, chars|
    next_chars = chars.uniq.sort
    next_chars << "-" if next_chars.delete("-") # literal '-' in a glob class
    tail = next_chars.empty? ? "?*" : "[!" + next_chars.join + "]*"
    globs << deny.call(prefix, tail)
    if !prefix.empty? && !prefix.end_with?("/") && !allowed[prefix]
      globs << deny.call(prefix[0...-1], "[" + prefix[-1] + "]")
    end
  end
  globs.uniq.sort
end

config = docs / "_config.yml"
settings = YAML.safe_load_file(config)
abort "Bare Jekyll includes bypass the public path filter" unless settings.fetch("include").all? { |rule| rule.include?("/") }
paths = catalog.map { |chapter| chapter.fetch("path") } + settings.fetch("pages_assets")
filter = exclude_globs(paths)
header = config.read.split("# Generated path filter\n").first
# Wrap the machine-generated YAML in groups for readable diffs.
body = filter.each_slice(6).map { |row| "  " + row.map(&:to_json).join(", ") }.join(",\n")
sync(config, header + "# Generated path filter\nexclude: [\n" + body + "\n]\n", check)
