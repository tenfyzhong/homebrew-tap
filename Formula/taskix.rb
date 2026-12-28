# frozen_string_literal: true

# Standalone Taskix CLI and bundled Obsidian sync integration.
local_library = File.expand_path("../lib/agentix_local_build.rb", __dir__)
local_library = File.expand_path("../share/taskix/agentix_local_build.rb", __dir__) unless File.file?(local_library)
require local_library

class Taskix < Formula
  desc "Coordinate agent tasks with leases, plans, and Markdown boards"
  homepage "https://github.com/tenfyzhong/agentix"
  url "https://github.com/tenfyzhong/agentix/archive/refs/tags/0.10.0.tar.gz"
  sha256 "e2167b813cc323e7117a17d0eb9aa4d1ca6d7e94e0da9c732294e2fd680b71ac"
  license "MIT"

  bottle do
    root_url "https://github.com/tenfyzhong/agentix/releases/download/0.10.0"
    sha256 cellar: :any_skip_relocation, arm64_sequoia: "17278a049f009d25bb7de3e225060edefdebb753a1e4c6cf9724ea35bc1574ec"
    sha256 cellar: :any_skip_relocation, arm64_linux:   "8c09e64149fdb81770c9d28d4b64192fc903908942b8ff16737c8544b7cf8426"
    sha256 cellar: :any_skip_relocation, x86_64_linux:  "f5f17c6a50944038895ac26810da523c20ca88a2db283ab0033a4c16d4fc2eca"
  end

  AgentixLocalBuild.configure(self, "taskix", __dir__)
  unless AgentixLocalBuild.active?("taskix", __dir__)
    head "https://github.com/tenfyzhong/agentix.git", branch: "main"
  end

  unless AgentixLocalBuild.active?("taskix", __dir__)
    depends_on "rust" => :build
  end

  def install
    local_build = AgentixLocalBuild.active?("taskix", __dir__)
    if local_build
      bin.install "bin/taskix"
    else
      system "bash", ".github/scripts/set-release-version.sh", version.to_s unless build.head?
      system "cargo", "install", *std_cargo_args(path: "crates/taskix")
    end
    AgentixLocalBuild.install(self, "taskix", __dir__)
    pkgshare.install "config/taskix.example.toml"

    bash_completion.install "completions/taskix.bash" => "taskix"
    zsh_completion.install "completions/_taskix"
    fish_completion.install "completions/taskix.fish"
  end

  def legacy_service?
    !version.head? && !version.to_s.start_with?("0.0.0-local.") && version <= Version.new("0.5.0")
  end

  service do
    if f.legacy_service?
      run [opt_bin/"taskix", "memory", "serve"]
    else
      run [opt_bin/"taskix", "serve"]
    end
    keep_alive true
    stop_timeout 30
    log_path var/"log/taskix.log"
    error_log_path var/"log/taskix.err.log"
  end

  def caveats
    <<~EOS
      Before using Taskix, copy the example configuration if you do not have one:
        mkdir -p ~/.config/taskix
        cp -n #{pkgshare}/taskix.example.toml ~/.config/taskix/config.toml

      Then edit ~/.config/taskix/config.toml for your Obsidian vault.
      When upgrading, keep your existing configuration and review the example
      for new settings.

      After installation or upgrade, configure Obsidian and Taskix host plugins
      (codex, agy, claude, pi, omp, opencode). If taskix --help lists setup, run:
        taskix setup
      Rerun `taskix setup` after upgrades to incrementally update plugins via Git
      without re-cloning, or target a single integration such as:
        taskix setup obsidian
        taskix setup codex
        taskix setup agy
      Pass `--ref <branch-or-tag>` to select a specific Git ref, or `--uninstall`
      to remove host plugins. On older builds such as 0.9.2, use
      taskix obsidian setup instead.

      Configure [memory] in config.toml. Builds containing Agentix PR #200 load
      taskix.env beside config.toml; put TASKIX_MEMORY_ENABLED=true and provider
      credentials there. Inherited variables override file defaults.
      This is not available in stable 0.7.3. See the tap README for migration.
      Older builds require exported login-shell variables; for fish use set -Ux.
      Start the Taskix service:
        brew services start tenfyzhong/tap/taskix

      Restart the service and resident plugins after editing env files or shell
      variables. For TOML changes affecting future service work, use:
        taskix reload
      Once taskix status reports the service is online, run taskix sync.
      Legacy release 0.5.0 uses taskix memory serve, reload and status instead.
    EOS
  end

  test do
    service_args = legacy_service? ? %w[memory serve] : %w[serve]
    assert_equal [opt_bin/"taskix", *service_args].map(&:to_s), service.command

    assert_match "cp -n #{pkgshare}/taskix.example.toml ~/.config/taskix/config.toml", caveats
    assert_match "Then edit ~/.config/taskix/config.toml", caveats
    assert_match "taskix setup obsidian", caveats
    assert_match "taskix sync", caveats
    assert_match "brew services start tenfyzhong/tap/taskix", caveats

    assert_path_exists bash_completion/"taskix"
    assert_path_exists zsh_completion/"_taskix"
    assert_path_exists fish_completion/"taskix.fish"
    assert_path_exists pkgshare/"taskix.example.toml"
    assert_match "taskix ", shell_output("#{bin}/taskix --version")
    local_build = AgentixLocalBuild.active?("taskix", __dir__)
    if !build.head? && !local_build
      assert_match version.to_s, shell_output("#{bin}/taskix --version")
    end

    (testpath/"documents/.obsidian").mkpath
    system bin/"taskix", "--config", testpath/"config.toml", "init",
           "--root", testpath/"documents",
           "--database", testpath/"tasks.sqlite3"
    assert_path_exists testpath/"config.toml"
    assert_path_exists testpath/"tasks.sqlite3"
    assert_path_exists testpath/"documents/Dashboard.base"
    help = shell_output("#{bin}/taskix --help")
    setup = help.match?(/^\s+setup\s/) ? %w[setup obsidian] : %w[obsidian setup]
    system bin/"taskix", *setup, "--help"

    # The isolated test database has no running Taskix service.
    offline = " --offline" if help.match?(/^\s+--offline(?:\s|$)/)
    output = shell_output("#{bin}/taskix --config #{testpath}/config.toml --json#{offline} project list")
    result = JSON.parse(output)
    assert_equal true, result["ok"]
    assert_equal [], result["result"]
  end
end
