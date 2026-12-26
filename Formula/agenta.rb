class Agenta < Formula
  desc "Coordinate local coding agents through a shared message bus"
  homepage "https://github.com/tenfyzhong/agenta"
  license "MIT"

  head do
    url "https://github.com/tenfyzhong/agenta.git", branch: "main"
    depends_on "go" => :build
  end

  # BEGIN AGENTA RELEASE
  # END AGENTA RELEASE

  def install
    if build.head?
      system "go", "build", *std_go_args(output: bin/"agenta", ldflags: "-s -w -X main.version=dev"), "./cmd/agenta"
    else
      bin.install "agenta"
    end
  end

  test do
    assert_equal (build.head? ? "dev" : version.to_s), shell_output("#{bin}/agenta version").strip
    ENV["AGENTA_HOME"] = (testpath/"data").to_s
    ENV["XDG_CONFIG_HOME"] = (testpath/"config").to_s
    paths = JSON.parse(shell_output("#{bin}/agenta paths"))
    assert_equal (testpath/"data").to_s, paths.fetch("data")
    assert_equal (testpath/"data/plans").to_s, paths.fetch("plans")
    assert_equal (testpath/"config/agenta").to_s, paths.fetch("config")
    refute_path_exists testpath/"data"
  end
end
