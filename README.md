# One sheep, two ways · 一只小羊，两种做法

**Live demo:** https://stonebuilds.github.io/sheep-two-ways/

While making animals for our cozy game [Chimevale](https://chimevale.com), we built the same sheep twice:

- a **paper doll**: one AI-painted sheep, cut into parts by "erase" edits used as masks, rigged and animated in code, 8 facings from 5 paintings (~170 KB);
- a **3D sheep modeled entirely in code**: no image files, ~7 meshes, right from every angle.

(The 3D design kept evolving after the doll was dropped, so coat colour, horns and face differ.) The demo shows both side by side, driven by the same behaviour and camera. The write-up on the page explains the pipeline and why the game ships the 3D one (turning pops, only one camera angle works, every new coat / lamb / variant is another round of painting).

给治愈系小游戏《风铃溪谷》做小动物时，我们把同一只小羊做了两遍：AI 画好再拆成零件的**纸偶**，和完全用代码建模的 **3D**。（放弃纸偶以后 3D 小羊又改了几版，所以毛色、羊角、脸不完全一样。）演示页里两只并排、同一套动作和镜头；页面里的文章讲了纸偶的做法，以及为什么游戏最后用了 3D。

## Files · 文件

| Path | What |
|---|---|
| `index.html`, `demo.js` | the page and the side-by-side demo |
| `lib/sheep-doll.js` | paper-doll runtime: parts, poses (walk / idle / graze / sleep / happy hop), choosing a facing, paper-flip turn |
| `lib/sheep-model.js` | the code-modeled 3D sheep |
| `lib/toon.js`, `lib/camera.js` | outline + camera-facing helpers (as in the game) |
| `assets/` | the 5 rig atlases (WebP) + rigs (JSON) |
| `art/` | every source image (AI-generated) the tools read |
| `tools/sheep_rig.py` | first facing: parts sheet → registered rig + atlas (+ `--preview` video, needs `imageio-ffmpeg`) |
| `tools/sheep_rig_dir.py <s\|e\|ne\|n>` | other facings: whole sheep + "erase" edits used as masks → rig + atlas |
| `tools/sheep_head_split.py`, `tools/sheep_head_parts.py` | ears / mouth split by "erase and subtract" |
| `tools/codex_edit.sh` | one AI image edit through the Codex CLI (uses your own login) |

Re-running the tools on `art/` reproduces `assets/` byte for byte:

```sh
pip install numpy pillow
python tools/sheep_rig_dir.py s     # and e, ne, n
python tools/sheep_rig.py
```

Run the page locally (it needs a web server, not `file://`):

```sh
python -m http.server
# open http://localhost:8000
```

Three.js 0.186.1 is loaded from a CDN through an import map; nothing to build.

## Status · 说明

Provided as is, with no promise of maintenance — it's a snapshot of what we tried. Discussion and better ideas are very welcome in Issues.

按原样提供，不保证维护；欢迎在 Issues 里讨论更好的做法。

## License

- Code (`*.js`, `*.html`, `*.py`, `*.sh`): MIT — see [LICENSE](LICENSE).
- Images (`art/`, `assets/*.webp`, `img/`): CC BY-NC 4.0 — see [LICENSE-ART.md](LICENSE-ART.md).

代码 MIT；图片 CC BY-NC 4.0（可学习、非商用，注明出处）。
