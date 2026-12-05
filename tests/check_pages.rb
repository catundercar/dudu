# Check the exact output tree of the GitHub Pages branch build before release.
require "cgi"
require "ipaddr"
require "pathname"
require "yaml"

docs = Pathname.new(__dir__).parent / "docs"
site = Pathname.new(ARGV.fetch(0))
catalog = YAML.safe_load_file(docs / "_data/chapters.yml").flat_map { |group| group.fetch("chapters") }
chapters = catalog.map { |c| c.fetch("path") }
# Unregistered source files may be private. Only reviewed catalog entries
# must be tracked; the artifact check below rejects all extra output paths.
tracked = IO.popen(["git", "-C", docs.parent.to_s, "ls-files", "-z"], &:read).split("\0")
sources = catalog.map { |c| c.fetch("source") }
missing = sources - tracked
abort "Untracked catalog sources: #{missing}" unless missing.empty?
abort "Duplicate entry in sidebar" unless sources.uniq == sources && chapters.uniq == chapters
assets = YAML.safe_load_file(docs / "_config.yml").fetch("pages_assets")
expected = (assets + chapters.map { |path| path.sub(/\.md$/, ".html") }).sort
files = site.glob("**/*", File::FNM_DOTMATCH).select(&:file?)
actual = files.map { |path| path.relative_path_from(site).to_s }.sort
abort "Unexpected output: #{actual - expected}; missing: #{expected - actual}" unless actual == expected

# Operator-supplied names stay outside the repository.
terms = ENV.fetch("PAGES_PRIVATE_TERMS", "").lines.map(&:strip).reject(&:empty?)
paths = %r{/(?:Users|home)/[^/\s]+|/var/folders/|[A-Z]:[\\/]+Users[\\/]+|file://|\b[\w-]+\.(?:local|lan|internal)\b}i
cg_nat = IPAddr.new((100 << 24) + (64 << 16), Socket::AF_INET).mask(10) # RFC 6598
addresses = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])|(?<![\w:])(?:f[cd][\da-f]{2}|fe[89ab][\da-f]):[\da-f:]+/i
source_paths = sources.map { |source| docs.parent / source } + [docs / "_data/chapters.yml"]
texts = files.select { |path| %w[.html .css .js .svg .xml .txt].include?(path.extname) }
(source_paths + texts).each do |path|
  content = CGI.unescapeHTML(path.read)
  abort "Unregistered input rendered into #{path.basename}" if content.include?("UnregisteredPagesScopeProbe")
  private_ip = content.scan(addresses).any? do |literal|
    ip = IPAddr.new(literal)
    ip.private? || ip.loopback? || ip.link_local? || cg_nat.include?(ip)
  rescue IPAddr::InvalidAddressError
    false
  end
  if private_ip || content.match?(paths) || terms.any? { |term| content.downcase.include?(term.downcase) }
    abort "Private identifier in #{path.basename}"
  end
end
puts "Checked #{actual.size} published files and #{chapters.size} catalog entries."
