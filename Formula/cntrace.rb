# frozen_string_literal: true

class Cntrace < Formula
  desc "Trace network paths and identify Chinese carrier backbones"
  homepage "https://github.com/tenfyzhong/cntrace"
  url "https://github.com/tenfyzhong/cntrace/archive/refs/tags/0.1.1.tar.gz"
  sha256 "84680ae1f91c7c115fa279587b0c871d0f8d5c206b320298283ffd6329f08bd5"
  license "MIT"

  bottle do
    root_url "https://github.com/tenfyzhong/cntrace/releases/download/0.1.1"
    sha256 cellar: :any_skip_relocation, arm64_golden_gate: "279130a32a0a09cb01801ef2a77ae1b21913cd87fe5664f8554bbcb77f1ac2b1"
    sha256 cellar: :any_skip_relocation, arm64_tahoe:       "fcc7e56fa75cd7360161571f9ea40b4846a3fcb6adf56cb32d1c85c70d3e7c51"
    sha256 cellar: :any_skip_relocation, arm64_sequoia:     "655089ba92e49661d40dd7ccd357fb1e42d86cb4f8d1002c8820f01a9db4a0b4"
    sha256 cellar: :any_skip_relocation, tahoe:             "639f241df3d2641d215309efb64771aae9dd0231b3ad323d0abdabe4541afc26"
    sha256 cellar: :any_skip_relocation, sequoia:           "387fc266e108e33a14cc0d1307820231a27ec6dd015bf4d8718bd66af21f8e10"
    sha256 cellar: :any,                 arm64_linux:       "10369561d7890ca711ca0c0fb131ef23591ea76fa7669cbdae2c22f46e0d9ab3"
    sha256 cellar: :any,                 x86_64_linux:      "a0a02eee17fa42cf6c2356414023e0a155e23ac5e30ffdf06aca64cf64f79203"
  end

  depends_on "rust" => :build

  def install
    ENV.prepend_path "PATH", formula_opt_bin("rust") if OS.mac? && Hardware::CPU.intel?
    system "cargo", "install", *std_cargo_args
    doc.install "README.md", "LICENSE", "THIRD_PARTY.md"
    doc.install "README.zh-CN.md" if File.exist?("README.zh-CN.md")
    (bash_completion/"cntrace").write <<~'CNTRACE_BASH'
      _cntrace() {
          local i cur prev opts cmd
          COMPREPLY=()
          if [[ "${BASH_VERSINFO[0]}" -ge 4 ]]; then
              cur="$2"
          else
              cur="${COMP_WORDS[COMP_CWORD]}"
          fi
          prev="$3"
          cmd=""
          opts=""

          for i in "${COMP_WORDS[@]:0:COMP_CWORD}"
          do
              case "${cmd},${i}" in
                  ",$1")
                      cmd="cntrace"
                      ;;
                  *)
                      ;;
              esac
          done

          case "${cmd}" in
              cntrace)
                  opts="-4 -6 -T -U -p -q -m -i -r -j -h -V --ipv4 --ipv6 --tcp --udp --port --queries --max-hops --timeout --interface --dns --report --json --no-color --asn-db --country-db --doctor --lang --help --version"
                  if [[ ${cur} == -* || ${COMP_CWORD} -eq 1 ]] ; then
                      COMPREPLY=( $(compgen -W "${opts}" -- "${cur}") )
                      return 0
                  fi
                  case "${prev}" in
                      --port)
                          COMPREPLY=($(compgen -f "${cur}"))
                          return 0
                          ;;
                      -p)
                          COMPREPLY=($(compgen -f "${cur}"))
                          return 0
                          ;;
                      --queries)
                          COMPREPLY=($(compgen -f "${cur}"))
                          return 0
                          ;;
                      -q)
                          COMPREPLY=($(compgen -f "${cur}"))
                          return 0
                          ;;
                      --max-hops)
                          COMPREPLY=($(compgen -f "${cur}"))
                          return 0
                          ;;
                      -m)
                          COMPREPLY=($(compgen -f "${cur}"))
                          return 0
                          ;;
                      --timeout)
                          COMPREPLY=($(compgen -f "${cur}"))
                          return 0
                          ;;
                      --interface)
                          COMPREPLY=($(compgen -f "${cur}"))
                          return 0
                          ;;
                      -i)
                          COMPREPLY=($(compgen -f "${cur}"))
                          return 0
                          ;;
                      --dns)
                          COMPREPLY=($(compgen -f "${cur}"))
                          return 0
                          ;;
                      --asn-db)
                          local oldifs
                          if [ -n "${IFS+x}" ]; then
                              oldifs="$IFS"
                          fi
                          IFS=$'\n'
                          COMPREPLY=($(compgen -f "${cur}"))
                          if [ -n "${oldifs+x}" ]; then
                              IFS="$oldifs"
                          fi
                          if [[ "${BASH_VERSINFO[0]}" -ge 4 ]]; then
                              compopt -o filenames
                          fi
                          return 0
                          ;;
                      --country-db)
                          local oldifs
                          if [ -n "${IFS+x}" ]; then
                              oldifs="$IFS"
                          fi
                          IFS=$'\n'
                          COMPREPLY=($(compgen -f "${cur}"))
                          if [ -n "${oldifs+x}" ]; then
                              IFS="$oldifs"
                          fi
                          if [[ "${BASH_VERSINFO[0]}" -ge 4 ]]; then
                              compopt -o filenames
                          fi
                          return 0
                          ;;
                      --lang)
                          COMPREPLY=($(compgen -W "auto en zh-CN zh-TW" -- "${cur}"))
                          return 0
                          ;;
                      *)
                          COMPREPLY=()
                          ;;
                  esac
                  COMPREPLY=( $(compgen -W "${opts}" -- "${cur}") )
                  return 0
                  ;;
          esac
      }

      if [[ "${BASH_VERSINFO[0]}" -eq 4 && "${BASH_VERSINFO[1]}" -ge 4 || "${BASH_VERSINFO[0]}" -gt 4 ]]; then
          complete -F _cntrace -o nosort -o bashdefault -o default cntrace
      else
          complete -F _cntrace -o bashdefault -o default cntrace
      fi
    CNTRACE_BASH
    (zsh_completion/"_cntrace").write <<~'CNTRACE_ZSH'
      #compdef cntrace

      autoload -U is-at-least

      _cntrace() {
          typeset -A opt_args
          typeset -a _arguments_options
          local ret=1

          if is-at-least 5.2; then
              _arguments_options=(-s -S -C)
          else
              _arguments_options=(-s -C)
          fi

          local context curcontext="$curcontext" state line
          _arguments "${_arguments_options[@]}" : \
      '-p+[Set the TCP or UDP destination port (1–65535).]:PORT:_default' \
      '--port=[Set the TCP or UDP destination port (1–65535).]:PORT:_default' \
      '-q+[Set the number of rounds (1–1000, default\: 3 for a trace or 20 for a report).]:COUNT:_default' \
      '--queries=[Set the number of rounds (1–1000, default\: 3 for a trace or 20 for a report).]:COUNT:_default' \
      '-m+[Set the maximum hop count (1–254, default\: 30).]:HOPS:_default' \
      '--max-hops=[Set the maximum hop count (1–254, default\: 30).]:HOPS:_default' \
      '--timeout=[Set the probe timeout in milliseconds (1–60000, default\: 1000).]:MS:_default' \
      '-i+[Use the specified non-tunnel network interface.]:INTERFACE:_default' \
      '--interface=[Use the specified non-tunnel network interface.]:INTERFACE:_default' \
      '--dns=[Resolve names through the specified DNS server IP.]:IP:_default' \
      '--asn-db=[Use a custom offline ASN database.]:PATH:_files' \
      '--country-db=[Use a custom offline country or region database.]:PATH:_files' \
      '--lang=[Override language detection (auto, en, zh-CN, zh-TW). The default is auto.]:LANGUAGE:(auto en zh-CN zh-TW)' \
      '-4[Use IPv4.]' \
      '--ipv4[Use IPv4.]' \
      '-6[Use IPv6.]' \
      '--ipv6[Use IPv6.]' \
      '-T[Use TCP probes.]' \
      '--tcp[Use TCP probes.]' \
      '-U[Use UDP probes.]' \
      '--udp[Use UDP probes.]' \
      '-r[Show a multi-round route quality report.]' \
      '--report[Show a multi-round route quality report.]' \
      '-j[Write language-independent JSON.]' \
      '--json[Write language-independent JSON.]' \
      '--no-color[Disable terminal colors.]' \
      '--doctor[Check permissions, interface, routes, and DNS configuration.]' \
      '-h[Print help.]' \
      '--help[Print help.]' \
      '-V[Print version.]' \
      '--version[Print version.]' \
      '::target -- Destination IP address or domain name.:_hosts' \
      && ret=0
      }

      (( $+functions[_cntrace_commands] )) ||
      _cntrace_commands() {
          local commands; commands=()
          _describe -t commands 'cntrace commands' commands "$@"
      }

      if [ "$funcstack[1]" = "_cntrace" ]; then
          _cntrace "$@"
      else
          compdef _cntrace cntrace
      fi
    CNTRACE_ZSH
    (fish_completion/"cntrace.fish").write <<~'CNTRACE_FISH'
      complete -c cntrace -s p -l port -d 'Set the TCP or UDP destination port (1–65535).' -r
      complete -c cntrace -s q -l queries -d 'Set the number of rounds (1–1000, default: 3 for a trace or 20 for a report).' -r
      complete -c cntrace -s m -l max-hops -d 'Set the maximum hop count (1–254, default: 30).' -r
      complete -c cntrace -l timeout -d 'Set the probe timeout in milliseconds (1–60000, default: 1000).' -r
      complete -c cntrace -s i -l interface -d 'Use the specified non-tunnel network interface.' -r
      complete -c cntrace -l dns -d 'Resolve names through the specified DNS server IP.' -r
      complete -c cntrace -l asn-db -d 'Use a custom offline ASN database.' -r -F
      complete -c cntrace -l country-db -d 'Use a custom offline country or region database.' -r -F
      complete -c cntrace -l lang -d 'Override language detection (auto, en, zh-CN, zh-TW). The default is auto.' -r -f -a "auto\t''
      en\t''
      zh-CN\t''
      zh-TW\t''"
      complete -c cntrace -s 4 -l ipv4 -d 'Use IPv4.'
      complete -c cntrace -s 6 -l ipv6 -d 'Use IPv6.'
      complete -c cntrace -s T -l tcp -d 'Use TCP probes.'
      complete -c cntrace -s U -l udp -d 'Use UDP probes.'
      complete -c cntrace -s r -l report -d 'Show a multi-round route quality report.'
      complete -c cntrace -s j -l json -d 'Write language-independent JSON.'
      complete -c cntrace -l no-color -d 'Disable terminal colors.'
      complete -c cntrace -l doctor -d 'Check permissions, interface, routes, and DNS configuration.'
      complete -c cntrace -s h -l help -d 'Print help.'
      complete -c cntrace -s V -l version -d 'Print version.'
    CNTRACE_FISH
  end

  test do
    assert_equal "cntrace #{version}", shell_output("#{bin}/cntrace --version").strip
    assert_match "--max-hops", shell_output("#{bin}/cntrace --lang en --help")
    assert_match "--report", (bash_completion/"cntrace").read
    assert_match "--report", (zsh_completion/"_cntrace").read
    assert_match "report", (fish_completion/"cntrace.fish").read
  end
end
