local_library = File.expand_path("../lib/agentix_local_build.rb", __dir__)
local_library = File.expand_path("../share/agentix/agentix_local_build.rb", __dir__) unless File.file?(local_library)
require local_library

class Agentix < Formula
  desc "Control local coding-agent sessions from IM"
  homepage "https://github.com/tenfyzhong/agentix"
  url "https://github.com/tenfyzhong/agentix/archive/refs/tags/0.10.0.tar.gz"
  sha256 "e2167b813cc323e7117a17d0eb9aa4d1ca6d7e94e0da9c732294e2fd680b71ac"
  license "MIT"

  bottle do
    root_url "https://github.com/tenfyzhong/agentix/releases/download/0.10.0"
    sha256 cellar: :any_skip_relocation, arm64_sequoia: "f45c54fa196234e0fe2f85f94e159e670432da2273ed8e15e3b4eebe8c3f1c4d"
    sha256 cellar: :any_skip_relocation, arm64_linux:   "529fd178ef206b200a324fa610886dbc612f558756727028ae1dfa0198e8cf07"
    sha256 cellar: :any_skip_relocation, x86_64_linux:  "024505f68465e33df714af2788519fac769bd5f76967c9bcdc8adf6d5e73cb38"
  end

  AgentixLocalBuild.configure(self, "agentix", __dir__)
  unless AgentixLocalBuild.active?("agentix", __dir__)
    head "https://github.com/tenfyzhong/agentix.git", branch: "main"
  end

  unless AgentixLocalBuild.active?("agentix", __dir__)
    depends_on "protobuf" => :build
    depends_on "rust" => :build
  end

  def install
    local_build = AgentixLocalBuild.active?("agentix", __dir__)
    if local_build
      bin.install "bin/agentix"
    else
      system "bash", ".github/scripts/set-release-version.sh", version.to_s unless build.head?
      system "cargo", "install", *std_cargo_args(path: "crates/agentix")
    end
    AgentixLocalBuild.install(self, "agentix", __dir__)
    pkgshare.install "config/agentix.example.toml"

    bash_completion.install "completions/agentix.bash" => "agentix"
    zsh_completion.install "completions/_agentix"
    fish_completion.install "completions/agentix.fish"
  end

  service do
    run [opt_bin/"agentix", "serve"]
    keep_alive true
    # Allow Agentix to drain work and reap its owned Codex process group.
    stop_timeout 30
    log_path var/"log/agentix.log"
    error_log_path var/"log/agentix.err.log"
  end

  def caveats
    <<~EOS
      For a first-time installation, copy the example configuration.
        mkdir -p ~/.config/agentix
        cp -n #{pkgshare}/agentix.example.toml ~/.config/agentix/config.toml

      Builds containing Agentix PR #200 also load agentix.env beside config.toml.
      Put environment defaults and credentials there; inherited variables win.
      This is not available in stable 0.7.3. See the tap README for migration.
      Restart the service and resident plugins after editing the env file.

      Edit ~/.config/agentix/config.toml and start the service.
        brew services start tenfyzhong/tap/agentix

      To install or incrementally update Agentix host integrations and plugins
      (Codex shell wrapper and Agentix Bridge plugins for detected hosts:
      codex, agy, claude, pi, omp, opencode), check that agentix --help lists
      setup and run:
        agentix setup

      You can also configure a single host (for example `agentix setup agy` or
      `agentix setup claude`), rerun `agentix setup` after upgrades to update
      plugins via Git without re-cloning, or pass `--ref <branch-or-tag>`.

      For Codex integration, install the official standalone Codex CLI
      (0.153.0 or later). Agentix 0.9.2 predates the setup command.
      Run once in each shell you use (fish, zsh or bash).
        agentix setup codex
      Setup adds ~/.local/share/agentix/bin to your shell's PATH. Use
      --shell fish, --shell zsh or --shell bash to select a shell explicitly.
      Open a new terminal and run codex as usual. The shared proxy starts
      on demand. Check the session with agentix client sessions.
      Before removing Agentix, undo setup in each configured shell.
        agentix setup codex --uninstall
    EOS
  end

  test do
    local_build = AgentixLocalBuild.active?("agentix", __dir__)
    if local_build
      assert_nil head
    else
      assert_equal "https://github.com/tenfyzhong/agentix.git", head&.url
      assert_equal "main", head.specs[:branch]
    end
    assert_path_exists bash_completion/"agentix"
    assert_path_exists zsh_completion/"_agentix"
    assert_path_exists fish_completion/"agentix.fish"
    assert_path_exists pkgshare/"agentix.example.toml"
    assert_match "agentix ", shell_output("#{bin}/agentix --version")
    if shell_output("#{bin}/agentix --help").match?(/^\s+setup\s/)
      assert_match "--uninstall", shell_output("#{bin}/agentix setup codex --help")
    end
    if !build.head? && !local_build
      assert_match version.to_s, shell_output("#{bin}/agentix --version")
    end
  end
end
