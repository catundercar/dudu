# Add untracked collision fixtures to an isolated Pages build source. The
# normal artifact check also catches raw Markdown, assets and extra pages.
require "pathname"
require "fileutils"

source = Pathname.new(ARGV.fetch(0))
paths = %w[design/README.md research/README.md design/guide.md design/index.html
           reference/site.css design/prototypes/repo-discussion/guide.md
           design/pm-orchestration-architecture.md.backup pages/reader.html
           _posts/2000-01-01-internal.md]
paths.each do |path|
  file = source / path
  abort "Fixture would overwrite #{path}" if file.exist?
  FileUtils.mkdir_p(file.dirname)
  file.write("UnregisteredPagesScopeProbe\n")
end
# Would replace an approved page if its unregistered source were processed.
(source / "research/README.md").write("---\npermalink: /guide.html\n---\nUnregisteredPagesScopeProbe\n")
