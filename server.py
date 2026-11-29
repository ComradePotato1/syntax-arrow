#!/usr/bin/env python3
"""
Lightweight local server for SyntaxArrow.
Serves static files and provides optional /api/compile using pdflatex + pdftoppm
so students can verify exact LaTeX rendering against ling-200b styles.
"""

import base64
import json
import os
import shutil
import subprocess
import tempfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
HAS_PDFLATEX = shutil.which("pdflatex") is not None and shutil.which("pdftoppm") is not None

# Fallback preamble reproducing ling-200b.cls TikZ/arrow/gloss macros when libertine.sty or expex.sty is absent
FALLBACK_PREAMBLE = r"""
\documentclass[11pt,border=24pt]{standalone}
\usepackage[utf8]{inputenc}
\usepackage{amsmath}
\usepackage{tikz}
\usepackage{soulutf8}
\usepackage{pifont}
\usepackage{xspace}
\usetikzlibrary{arrows,decorations.markings,decorations.pathreplacing,decorations.pathmorphing,positioning}

\newcommand{\ol}[2][]{\textit{#2}\ifx&#1&\else\ `#1'\fi}
\newcommand{\br}[1]{$[$\,#1\,$]$}
\newcommand{\lb}[2]{\ensuremath{[_\text{#1}\,\text{#2}\,]}}
\newcommand{\gap}[0]{\rule[-1.25pt]{1.5em}{0.75pt}\,}
\newcommand{\ind}[1]{\ensuremath{_{#1}}}
\newcommand{\unpronounced}[1]{\st{\mbox{#1}}}
\newcommand{\tr}[1]{\ensuremath{t\ind{#1}}}
\newcommand{\primary}[1]{\textbf{#1}}
\newcommand{\secondary}[1]{\textit{#1}}
\newcommand{\pbr}[1]{\br{\primary{#1}}}
\newcommand{\sbr}[1]{\br{\secondary{#1}}}
\newcommand{\head}[1]{#1$^0$}
\newcommand{\spec}[1]{\mbox{[Spec, #1]}}
\newcommand{\comp}[1]{\mbox{[Comp, #1]}}
\newcommand{\xbar}[1]{\ensuremath{\overline{\textrm{#1}}}}
\newcommand{\ja}[0]{\ding{51}}
\newcommand{\nej}[0]{\ding{55}}
\newcommand{\feature}[1]{{\scshape [#1]}}
\newcommand{\hf}[1]{\feature{$+$#1$+$}}
\newcommand{\mf}[1]{\feature{$\bullet$#1$\bullet$}}
\newcommand{\mvf}[1]{\feature{$\wedge$#1$\wedge$}}
\newcommand{\af}[1]{\feature{$\star$#1$\star$}}
\newcommand{\shf}[1]{\hphantom{\scriptsize\,\ja}\hf{#1}{\scriptsize\,\ja}}
\newcommand{\smf}[1]{\hphantom{\scriptsize\,\ja}\mf{#1}{\scriptsize\,\ja}}
\newcommand{\smvf}[1]{\hphantom{\scriptsize\,\ja}\mvf{#1}{\scriptsize\,\ja}}
\newcommand{\saf}[1]{\hphantom{\scriptsize\,\ja}\af{#1}{\scriptsize\,\ja}}
\newcommand{\vP}[0]{\textit{v}P\xspace}
\newcommand{\littlev}[0]{\textit{v}\xspace}
\newcommand{\Merge}[0]{\textsc{Merge}\xspace}
\newcommand{\Agree}[0]{\textsc{Agree}\xspace}
\newcommand{\wh}[0]{\textit{wh}}
\newcommand{\Wh}[0]{\textit{Wh}}
\newcommand{\abar}[0]{\xbar{A}}
\newcommand{\pres}[0]{Tns$_{\textsc{pres}}$}
\newcommand{\past}[0]{Tns$_{\textsc{past}}$}

\tikzset{
    text height=0.65em,
    >=stealth,
}
\tikzstyle{every picture}+=[>=stealth, anchor=base, text depth=0ex]

\newcommand{\tkn}[2]{%
    ~\tikz[na]{\node[yshift=-0.2ex](#1){\hspace*{-0.5ex}#2};~}}
\tikzstyle{na} = [remember picture,
                  baseline=-0.2ex,
                  inner xsep=0pt,
                  inner ysep=4pt,
                  outer xsep=0ex]

\newenvironment{tikzbracket}{\begin{tikzpicture}[overlay, remember picture]}{\end{tikzpicture}}

\tikzset{
    mvt/.style = {->, rounded corners=1pt, semithick},
    binding/.style = {o, rounded corners=1pt, semithick},
    agree/.style = {o, rounded corners=1pt, dotted, very thick},
    reconstruct/.style = {densely dashed},
    focus/.style = {
        semithick, decorate,
        decoration={snake, amplitude=0.4ex, segment length=1.25ex,
        post length=0.75ex}, transform canvas={yshift=-1ex}},
    o/.style = {
        shorten >=#1, shorten <=#1,
        decoration={markings,
            mark=at position 0 with {\fill circle [xshift=#1,radius=#1];},
            mark=at position 1 with {\fill circle [xshift=-#1,radius=#1];},
        },
        postaction=decorate
    },
    o/.default=1.75pt,
    arrow-label/.style = {pos=0.25, yshift=0.9ex, font=\itshape\small},
    arrow-label-below/.style = {pos=0.25, below, font=\itshape\small, yshift=0.4ex},
    arrow-icon/.style = {pos=0.25, yshift=-0.7ex},
}

\newlength{\ArrowHeight}
\setlength{\ArrowHeight}{2.5ex}
\newlength{\BelowArrowSkip}
\setlength{\BelowArrowSkip}{2.75ex}
\newlength{\AboveArrowSkip}
\setlength{\AboveArrowSkip}{2.75ex}

% Minimal expex fallbacks when expex.sty is not installed locally
\newcommand{\ljudge}[1]{\makebox[0pt][r]{#1}}
\def\ex{\begingroup\par\noindent}
\def\xe{\par\endgroup}
\def\begingl{\par\begingroup}
\def\endgl{\endgroup\par}
\def\glpreamble#1//{\noindent\textit{#1}\par}
\def\gla#1//{\noindent #1\par}
\def\glb#1//{\noindent #1\par}
\def\glc#1//{\noindent #1\par}
\def\glft#1//{\noindent #1\par}
"""


def compile_arrow_snippet(example_body: str):
    if not HAS_PDFLATEX:
        return {"ok": False, "error": "pdflatex or pdftoppm is not available on this machine."}

    with tempfile.TemporaryDirectory() as tmp:
        cls_src = os.path.join(ROOT_DIR, "ling-200b.cls")
        use_cls = False
        if os.path.exists(cls_src):
            kp_lib = subprocess.run(["kpsewhich", "libertine.sty"], capture_output=True, text=True)
            kp_exp = subprocess.run(["kpsewhich", "expex.sty"], capture_output=True, text=True)
            if kp_lib.returncode == 0 and kp_lib.stdout.strip() and kp_exp.returncode == 0 and kp_exp.stdout.strip():
                shutil.copy(cls_src, os.path.join(tmp, "ling-200b.cls"))
                use_cls = True

        if use_cls:
            doc = (
                "\\documentclass{ling-200b}\n"
                "\\title{Preview}\\author{Student}\\classnum{ling 200b}\\classtitle{Syntax}\n"
                "\\pagestyle{empty}\n"
                "\\begin{document}\n"
                "\\vspace*{\\AboveArrowSkip}\n"
                "\\ex\n"
                f"{example_body}\n"
                "\\xe\n"
                "\\end{document}\n"
            )
        else:
            doc = (
                FALLBACK_PREAMBLE
                + "\n\\begin{document}\n"
                + "\\begin{minipage}{45pc}\n"
                + "\\vspace*{2.5em}\n"
                + "\\ex\n"
                + example_body
                + "\n\\xe\n"
                + "\\vspace*{2.5em}\n"
                + "\\end{minipage}\n"
                + "\\end{document}\n"
            )

        tex_path = os.path.join(tmp, "example.tex")
        with open(tex_path, "w", encoding="utf-8") as f:
            f.write(doc)

        # TikZ remember picture requires 2 pdflatex passes to resolve coordinates
        proc = None
        for _ in range(2):
            proc = subprocess.run(
                ["pdflatex", "-interaction=nonstopmode", "-halt-on-error", "example.tex"],
                cwd=tmp,
                capture_output=True,
                text=True,
                timeout=20,
            )
            if proc.returncode != 0:
                break

        pdf_path = os.path.join(tmp, "example.pdf")
        if proc.returncode != 0 or not os.path.exists(pdf_path):
            return {"ok": False, "log": proc.stdout[-3000:] + "\n" + proc.stderr[-1000:]}

        png_prefix = os.path.join(tmp, "out")
        subprocess.run(
            ["pdftoppm", "-png", "-r", "200", "-singlefile", pdf_path, png_prefix],
            cwd=tmp,
            capture_output=True,
            timeout=15,
            check=True,
        )
        png_path = png_prefix + ".png"
        with open(png_path, "rb") as img:
            b64 = base64.b64encode(img.read()).decode("ascii")
        return {"ok": True, "imageBase64": b64}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT_DIR, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()

    def do_GET(self):
        if self.path == "/api/health":
            payload = json.dumps({"ok": True, "pdflatex": HAS_PDFLATEX}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        super().do_GET()

    def do_POST(self):
        if self.path == "/api/compile":
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length)
            try:
                body = json.loads(raw.decode("utf-8"))
                result = compile_arrow_snippet(body.get("latex", ""))
            except Exception as exc:
                result = {"ok": False, "error": str(exc)}
            payload = json.dumps(result).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        self.send_error(404)


def main():
    port = int(os.environ.get("PORT", "8080"))
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"SyntaxArrow running at http://127.0.0.1:{port} (pdflatex={HAS_PDFLATEX})")
    server.serve_forever()


if __name__ == "__main__":
    main()
