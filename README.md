# Math Plotter

Insert mathematical graphs into Obsidian notes through a form. You type normal math (`sin^2(x)`, `x^2+y^2`) and the plugin takes care of the rest — no TikZ, PGFPlots, or Octave syntax to learn. Each graph is stored as a small JSON block in the note and rendered as an SVG in Reading View.

After installing, enable it under **Settings → Community plugins → Math Plotter** and reload Obsidian.

## Sample output

These SVGs were exported from Math Plotter:

| | | |
|:---:|:---:|:---:|
| ![2D sine wave](samples/sinious.svg) | ![Function with point](samples/FunctionGraphwithpoint.svg) | ![Fourier-style wave](samples/fourier.svg) |
| 2D function | 2D function + labeled point | Oscillating 2D plot |
| ![3D curved surface](samples/curved.svg) | ![PDE heat surface](samples/heateuqation.svg) | ![PDE colored surface](samples/PDE.svg) |
| 3D surface (heat colormap) | Heat-equation style surface | PDE solution surface |
| ![PDE surface variant](samples/PDE2.svg) | ![PDE wireframe](samples/blackPDE.svg) | |
| Another 3D PDE plot | Wireframe 3D surface | |

Backgrounds are transparent, so graphs sit directly on the note.

## What's new

- **TikZ-style figures.** Graphs now look like hand-written TikZ: Computer Modern type, stealth-arrow axes that run past the data, labels at the arrow tips, small ticks, π-multiples on the axis when a range uses `pi`, and very thick curves. Grids are off by default (turn them on in Appearance). **Dashed lines at x = / y =** adds gray guide lines, like `\draw[dashed,gray]`.
- **Panels below, left or right.** Each expression after the first has a placement menu: *Same axes*, *Below*, *Right* or *Left*. Panels line up into one figure, so you can stack signals with shared x-axes or put a 2D curve next to a 3D surface.
- **Implicit 3D surfaces.** `x^3 + y^3 + z^3 = 1`, `x^2 + y^2 + z^2 = 4` or a torus are drawn as shaded surfaces (marching tetrahedra).
- **Complex functions in 3D.** Each complex row has its own view menu: *2D colour plot* (domain colouring) or a 3D surface of |f|, Re f or Im f, coloured by the argument. Put a 2D plot and a 3D surface side by side by placing the second one *Right* or *Below*.
- **Colour cubes.** `E(x,y,z) = \sin(x)\cos(y) + z/5` paints the field on the three visible faces of its box, with a colour bar (jet by default), like MATLAB's slice plots. For measured data, click **+ Data file…** under the expressions and pick a CSV from your vault (columns x, y, z, value). Each file you add becomes another cube to the right; change a row's placement to *Below* to start a new row of cubes. Gridded data is interpolated and scattered data uses the nearest sample. You can set the colour range (values beyond it saturate) and the colour bar label, e.g. `$E\,(cm^2/s^2)$`. Place several cubes below or beside each other for a figure grid.
- **ODE and PDE: equation + solution.** Pick the **ODE** or **PDE** tab, type the equation (`y'' + \omega^2 y = 0`, `u_t = k u_{xx}`), then the solution. Math Plotter checks the solution against the equation numerically and tells you if it doesn't satisfy it. Free constants become sliders. ODEs can show their direction field. PDE solutions u(x, t) plot as a surface over (x, t) or as snapshots at chosen times.

- **One field, automatic detection.** Type any expression and Math Plotter works out what it is: `sin(x)` is a function, `x^2 + y^2 = 9` an implicit curve, `y < 2x + 1` a shaded region, `r = 1 + \cos(\theta)` a polar curve, `(\cos t, \sin t)` a parametric curve, `z = x y` a surface. Every other letter becomes a **parameter with a slider**.
- **Inequalities.** `<`, `>`, `≤`, `≥` and chains like `-1 < y < \sin(x)` shade the region. Strict inequalities get a dashed boundary, non-strict ones a solid one.
- **Complex numbers.** Use `i` anywhere. `f(z)` is drawn with domain colouring (hue = argument, brightness = modulus). A complex-valued `f(x)` shows Re as a solid line and Im as a dashed one.
- **Slope fields.** `y' = x - y` draws the direction field. Every point you add becomes an initial condition with its own solution curve (RK4).
- **Several expressions per graph**, each in its own colour, Desmos-style.
- **Type math as math.** Expression fields are WYSIWYG math editors: `/` makes a fraction, `^` an exponent, `sqrt` a root, `pi`/`theta` turn into symbols, `<=` into ≤. What you see is stored as LaTeX in the graph block. (Powered by MathLive; its fonts are bundled, so nothing is downloaded.)
- **LaTeX everywhere.** Equations, the legend, parameters and axis names are typeset with Obsidian's MathJax instead of plain text.
- **Redesigned builder** with a live preview beside the form. Drag the preview to orbit 3D graphs.
- **Correct axis labels.** *x* sits at the right end of the horizontal axis and *y* at the top of the vertical one. This fixes the swapped/rotated labels.
- Sharper rendering: adaptive sampling that respects asymptotes, nicer automatic ranges, minor grid, matplotlib-style 3D box with shaded surfaces.

## What you can plot

| You type | You get |
|------|----------------|
| `sin(x)`, `y = x^2`, `f(x) = \frac{1}{x}` | 2D function |
| `x = y^2`, `x^2 + y^2 = 9`, `\sin(x y) = 0.5` | Implicit curve |
| `y < 4 - x^2`, `x^2 + y^2 \le 1`, `-1 < y < \sin x` | Shaded region (inequality) |
| `r = 2\sin(3\theta)` | Polar curve |
| `(\cos(3t), \sin(2t))`, `(\cos t, \sin t, t/5)` | Parametric 2D / 3D |
| `(1, 2), (3, 4), (5, 3)` | Points / data |
| `z = \sin(x)\cos(y)`, `x^2 - y^2` | 3D surface |
| `(z^2 - 1)/(z^2 + 1)` | Complex domain colouring |
| `\sqrt{x} + i\sin(x)` | Re/Im of a complex-valued function |
| `y' = x - y` | Slope field + solutions through your points |
| `x^3 + y^3 + z^3 = 1` | Implicit 3D surface |
| `E(x,y,z) = x y + z` or a CSV data file | Colour cube with a colour bar |
| ODE tab: `y'' + y = 0` with `y = A\cos(x) + B\sin(x)` | Checked solution, sliders for A, B |
| PDE tab: `u_t = k u_{xx}` with `u(x,t) = e^{-kt}\sin x` | Surface over (x, t), or snapshots in time |
| `a x^2 + b` | Any of the above, with sliders for `a`, `b` |
| `V_{out} = \begin{cases} 4.5 & V_{in} \le 4.5 \\ (V_{in}+9)/3 & 4.5 < V_{in} < 9 \\ 6 & V_{in} \ge 9 \end{cases}` | Piecewise function, with your own variable names on the axes |
| `y = x^2 \{0 \le x \le 3\}` | A curve drawn only on that interval (the **{ }** button on a row inserts one) |

Math Plotter doesn't symbolically solve ODEs or PDEs. You give the equation and a solution, and it checks the solution with finite differences at 28 points before plotting. Slope fields are integrated numerically. For anything else, enable the Octave engine in the settings tab.

## Inserting a graph

Three ways to get one into a note:

- click the line-chart ribbon icon (**Insert Function Plot**),
- run **Insert Function Plot** from the command palette,
- or just type an empty fenced code block:

````text
```graph

```
````

An inline builder appears in the note: a single expression field that shows the typeset equation and its detected type as you type. **More options** opens the full builder. It has an expression list (Enter adds a row), parameter sliders, and collapsible Window, Points, Appearance and Size sections, with a live preview on the right.

## Working with a rendered graph

Hovering a graph shows its toolbar: **Edit · Refresh · − · 100% · + · Export · Export PNG**. Edit reopens the builder, Refresh redraws the preview, the −/+ group is on-screen zoom (0.5×–2.5×, no recompile), and the export buttons download SVG or PNG.

The graph itself responds to the pointer:

- drag a 3D surface to rotate it (Shift+drag forces rotation if a point marker is under the cursor),
- press and drag a point marker to reposition it,
- pinch or Ctrl+scroll to zoom.

Rotation and point moves are saved back into the note's graph block when you let go. Exports capture whatever you're currently looking at, including a rotated view and moved points.

Math Plotter does not read or write the system clipboard.

## Writing math

Calculator-style input works everywhere:

```text
x^2 + y^2
sin^2(x)+cos^2(y)
exp(-2*t)*sin(x)*sin(y)
sqrt(x^2+y^2)
ln(x)          (log(x) works too)
pi / π
2sin(x)
```

LaTeX works too — pasted from a note or typed directly:

```text
\frac{x^2}{2} + \sqrt[3]{y}
e^{-t}\sin(\pi x)
\sum_{n=1}^{10} \frac{x^n}{n}
|x|,  \lfloor x \rfloor,  \lceil x \rceil
log_2(x)
```

Greek commands (`\alpha`) and typed Unicode (`α`, `x²`, `√`) are normalized before evaluation, absolute-value bars become `abs(...)`, and `\sum` / `\prod` with finite bounds are expanded out. Inverse trig functions return radians.

Titles and axis labels can contain math wrapped in `$…$`, e.g. `$e^{-y}\sin(x)$`. The LaTeX render compiles it for real. The fast renderer typesets it inline, with italic variables and raised exponents, and the legend under the graph uses Obsidian's MathJax.

Your expression is saved as-is in the block's `function` field — compilation to PGFPlots or Octave happens at render time only.

## Style and sizing

2D and ODE plots use a theme-aware line color by default (`auto`), with an optional grid (off by default) and custom line width (a number or a TikZ name such as `thick` or `very thick`). 3D and PDE surfaces default to a heat-colored mesh; the Style tab can switch them to wireframe or solid.

Axis line width (0.5–4) and label text size (8–32 px) are set per graph in the Style tab.

Two different size knobs, easy to confuse:

- **LaTeX size** — the real width/height of the figure. Affects export quality and label proportions. Preset or custom, in the Size tab.
- **Display scale** — how big the graph appears in Obsidian, 0.5× to 2.5×. Changed from the toolbar or by pinching, without recompiling anything.

## Settings

Under **Settings → Math Plotter**:

| Setting | Notes |
|---------|-------|
| Output format | SVG in Reading View; PNG available on export |
| LuaLaTeX fallback | Off by default; retries failed TikZJax renders if TeX is installed |
| Octave engine | Off by default; external numerical sampler for advanced use |
| Prefer Octave for 3D / ODE·PDE numeric | Only relevant when Octave is enabled |
| Debug mode | Shows generated TikZ in error details |

Per-graph size lives in the builder (Size tab), not in plugin settings.

## How rendering works

Normal graphs go through a built-in JavaScript sampler that draws SVG directly. That's the default path — fast, and no WASM compile on every edit.

When a graph needs more than the fast path can do, TikZJax (bundled WebAssembly) compiles the generated PGFPlots; the error panel offers a **High quality render** button in those cases. Octave, if you enable it, samples numerically through `octave-cli` and feeds CSV data to PGFPlots — not required for everyday plotting. LuaLaTeX is a last-resort fallback for plots TikZJax can't compile.

## Requirements

- Obsidian Desktop
- Node.js, only if building from source

Optional: GNU Octave CLI (`octave-cli`), LuaLaTeX + Poppler for the fallbacks.

## Troubleshooting

**Graph too small** — open Edit → Size and pick Large or Full width, or just zoom with the toolbar / pinch.

**Surface clipped** — widen the z range. For `z = x^2` on a wide x range, a narrow z range cuts most of the surface off.

**TikZJax failed** — enable the LuaLaTeX fallback in Advanced settings if you have MacTeX or TeX Live installed.

**Octave issues** — point the path at `octave-cli` (e.g. `/opt/homebrew/bin/octave-cli` on Apple Silicon), not the GUI app, and use **Test Octave** in settings.

**Invalid block** — use **Edit Graph** or **Reset Block** on the error panel.

Release process: [RELEASING.md](RELEASING.md)

## Developing the UI

The plugin's views can be rendered in a normal browser — no vault, no install step:

```bash
npm install
npm run preview
```

Then open <http://localhost:5173>. The page mounts the *real* views (graph builder,
rendered graph toolbar, settings tab) against mock data, loads the real
`styles.css`, and hot-reloads on every edit to UI code or CSS.

Pick a surface and a state from the toolbar (default / empty / long text / large
dataset / loading / error), switch between the Obsidian light and dark themes, and
resize the frame with the width presets. Anything that would normally hit Obsidian —
inserting a block, saving a rotation, probing for Octave — is logged in the event
console at the bottom instead of failing silently.

The preview lives in [`src/preview/`](src/preview) and is configured by
[`vite.preview.config.mts`](vite.preview.config.mts). It is development-only: the
Obsidian bundle (`npm run build`) never includes it.

Things that still need testing inside Obsidian: TikZJax/LuaLaTeX rendering, reading
and writing graph blocks in notes, the CodeMirror inline editor, file/PNG export
through the desktop app, and Octave.

Type checking:

```bash
npm run typecheck:preview
```

## License

[MIT](LICENSE) — Copyright © Sharbel Marshi
