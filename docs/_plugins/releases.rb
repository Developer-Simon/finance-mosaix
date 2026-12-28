# frozen_string_literal: true

# Reads ../CHANGELOG.md (written by release-please) into site.data:
# `releases` (newest first) and `latest_release`, with the download link of the Windows installer
# and the short text from ../release-notes/<version>.md (`brief`, may be missing).
# The file name of the installer follows `artifactName` in apps/desktop/electron-builder.yml;
# GitHub replaces the space in the product name with a dot.
Jekyll::Hooks.register :site, :post_read do |site|
  changelog = File.expand_path('../CHANGELOG.md', site.source)
  repo = "https://github.com/#{site.config['repository']}"
  heading = /\A## \[(?<version>[^\]]+)\]\([^)]*\)\s*(?:\((?<date>[\d-]+)\)|- (?<date>[\d-]+))/

  releases = File.read(changelog, encoding: 'utf-8').split(/^(?=## )/).filter_map do |section|
    match = heading.match(section)
    next unless match

    # Drop the commit links and entries that the changelog lists twice.
    lines = section.lines.drop(1).map { |line| line.gsub(%r{ \(\[[0-9a-f]{7}\]\([^)]*/commit/[^)]*\)\)}, '') }
    body = lines.chunk_while { |a, b| a == b && a.start_with?('* ', '- ') }.map(&:first).join.strip
    version = match[:version]
    notes = File.expand_path("../release-notes/#{version}.md", site.source)
    {
      'version' => version,
      'date' => match[:date],
      'url' => "#{repo}/releases/tag/v#{version}",
      'windows_url' => "#{repo}/releases/download/v#{version}/Finance.mosaix-#{version}-x64.exe",
      'body' => body,
      'brief' => (File.read(notes, encoding: 'utf-8').strip if File.exist?(notes))
    }
  end
  raise "No release found in #{changelog}" if releases.empty?

  site.data['releases'] = releases
  site.data['latest_release'] = releases.first
end
