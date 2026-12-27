# frozen_string_literal: true

require "digest"
require "json"
require "uri"

# Install Agenta from source, a bottle, or a local build archive.
class Agenta < Formula
  desc "Coordinate local coding agents through a shared message bus"
  homepage "https://github.com/tenfyzhong/agenta"
  # BEGIN AGENTA RELEASE
  url "https://github.com/tenfyzhong/agenta/archive/refs/tags/0.1.0.tar.gz"
  sha256 "7e21b36c598f94a1bd84b448d45a44d3e27b7d27b0613c6f4dcda207df33ecdc"
  # END AGENTA RELEASE
  license "MIT"

  bottle do
    root_url "https://github.com/tenfyzhong/agenta/releases/download/0.1.0"
    sha256 cellar: :any_skip_relocation, arm64_sequoia: "a3192b93bf4cb031f17ca4f2b7ab1eb08ee92e4039fe35264e4845815da48b82"
    sha256 cellar: :any_skip_relocation, arm64_linux:   "b195b4fc901bece80412386566d47209a661301f4c73539c7af37224fd3a9a5e"
    sha256 cellar: :any,                 x86_64_linux:  "6682e27aae058f13955d0b466f3933e74075908d4ad0efef0658a4c70228ce44"
  end

  def self.local_package
    archive = ENV.fetch("HOMEBREW_AGENTA_LOCAL_ARCHIVE", "")
    unless archive.empty?
      valid_archive = Pathname(archive).absolute? && archive.end_with?(".tar.gz") && File.file?(archive)
      raise "HOMEBREW_AGENTA_LOCAL_ARCHIVE must point to an existing absolute .tar.gz path" unless valid_archive

      return { "archive" => archive, "sha256" => Digest::SHA256.file(archive).hexdigest }
    end

    manifest = File.expand_path("../share/agenta/agenta-local.json", __dir__)
    JSON.parse(File.read(manifest)) if File.file?(manifest)
  end

  if (package = local_package)
    archive_url = URI::DEFAULT_PARSER.escape(package.fetch("archive"), %r{[^\w./~-]})
    checksum = package.fetch("sha256")
    identity = checksum[0, 12]
    url "file://#{archive_url}"
    sha256 checksum
    version "0.0.0-local.#{identity}"
  else
    head "https://github.com/tenfyzhong/agenta.git", branch: "main"
    depends_on "go" => :build
  end

  def install
    package = self.class.local_package
    if package
      bin.install "agenta"
      (pkgshare/"agenta-local.json").write(JSON.generate(package))
    else
      version_string = build.head? ? "dev" : version.to_s
      system "go", "build", *std_go_args(output: bin/"agenta", ldflags: "-X main.version=#{version_string}"),
             "./cmd/agenta"
    end

    generate_completions_from_executable bin/"agenta", "completion" if supports_completions?
  end

  # The 0.1.0 release and older local archives predate the completion command.
  def supports_completions?
    Utils.safe_popen_read(bin/"agenta", "help").include?("agenta completion ")
  end

  service do
    run [opt_bin/"agenta", "serve"]
    keep_alive true
    stop_timeout 30
    environment_variables PATH: "#{std_service_path_env}:#{Dir.home}/.local/bin:#{Dir.home}/go/bin"
    log_path var/"log/agenta.log"
    error_log_path var/"log/agenta.err.log"
  end

  test do
    package_manifest = pkgshare/"agenta-local.json"
    version_string = if build.head? || package_manifest.file?
      "dev"
    else
      version.to_s
    end
    assert_equal version_string, shell_output("#{bin}/agenta version").strip
    if supports_completions?
      assert_path_exists bash_completion/"agenta"
      assert_path_exists zsh_completion/"_agenta"
      assert_path_exists fish_completion/"agenta.fish"
    end
    ENV["AGENTA_HOME"] = (testpath/"data").to_s
    ENV["XDG_CONFIG_HOME"] = (testpath/"config").to_s
    paths = JSON.parse(shell_output("#{bin}/agenta paths"))
    assert_equal (testpath/"data").to_s, paths.fetch("data")
    assert_equal (testpath/"data/plans").to_s, paths.fetch("plans")
    assert_equal (testpath/"config/agenta").to_s, paths.fetch("config")
    refute_path_exists testpath/"data"
  end
end
