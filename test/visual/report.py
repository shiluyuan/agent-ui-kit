"""Build an offline review and check the approved Kit screenshots."""
import argparse
from html import escape
import json
from pathlib import Path
import shutil

from PIL import Image, ImageChops, ImageStat


HERE = Path(__file__).resolve().parent
OUT = HERE.parents[1] / "visual-output"
DEVICES = {"Desktop": ((1363, 936), (160, 110)), "Mobile": ((390, 844), (96, 208))}
RECIPES = ("morphic", "lobe-bubble", "lobe-document", "solid-glass")
STAGES = ("empty", "streaming", "tool", "approval")
FEATURES = {"scira": ("sources",), "assistant-ui": ("actions",), "kokonut": ("loading", "approval"), "voice-studio": ("audio",)}
FRAMEWORKS = ("react", "vue")


def compare(actual, expected):
    rgb = ImageChops.difference(actual, expected)
    red, green, blue = rgb.split()
    delta = ImageChops.lighter(ImageChops.lighter(red, green), blue)
    fraction = sum(delta.histogram()[13:]) / (delta.width * delta.height)
    blocks = (delta.crop((x, y, min(x + 8, delta.width), min(y + 8, delta.height)))
              for y in range(0, delta.height, 8) for x in range(0, delta.width, 8))
    worst = max(ImageStat.Stat(block).mean[0] for block in blocks)
    return fraction, worst, rgb


def reference_html(manifest, recipe, device):
    source = {"morphic": "morphic", "lobe-bubble": "lobe", "solid-glass": "solid"}.get(recipe)
    if source is None:
        if recipe in FEATURES:
            name = "kokonut-ui" if recipe == "kokonut" else recipe
            url = f"https://github.com/{manifest['repository']}/blob/{manifest['commit']}/docs/evidence/acceptance/{name}.md"
            return f'<a href="{escape(url)}">模板参考记录</a>'
        return "文档流以 Kit 截图作为回归基准。"
    details = manifest["cases"][source + device]
    url = f"https://github.com/{manifest['repository']}/blob/{manifest['commit']}/{details['path']}"
    label = {
        "morphic": "空白首页原图",
        "lobe": "官方气泡组件原图",
        "solid": "官方工作台原图",
    }[source]
    return f'<a href="{escape(url)}"><img class="reference" alt="{label}" src="reference/{details["thumbnail"]}">{label}</a>'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--record", action="store_true", help="Write candidates without updating approved files")
    args = parser.parse_args()
    capture = json.loads((OUT / "captures.json").read_text())
    cases = {scene["key"]: scene for scene in capture["cases"]}
    if len(cases) != 84 or len(capture["cases"]) != 84:
        raise ValueError("84 distinct captures required")
    manifest = json.loads((HERE / "reference" / "manifest.json").read_text())
    shutil.copytree(HERE / "reference", OUT / "reference", dirs_exist_ok=True)
    (OUT / "candidates").mkdir(exist_ok=True)
    results = []
    sections = []
    groups = [("", {name: STAGES for name in RECIPES}), ("-features", FEATURES)]
    for device, (viewport, size) in DEVICES.items():
        for suffix, recipes in groups:
            sheet_name = device + suffix
            width, height = size
            sheet = Image.new("RGB", (width * max(map(len, recipes.values())), height * len(recipes) * len(FRAMEWORKS)))
            diff_sheet = Image.new("RGB", sheet.size)
            expected = None
            if not args.record:
                with Image.open(HERE / "baseline" / (sheet_name + ".png")) as source:
                    expected = source.convert("RGB")
                if expected.size != sheet.size:
                    raise ValueError("Baseline shape mismatch: " + device)
            for ri, recipe in enumerate(recipes):
                figures = []
                for fi, framework in enumerate(FRAMEWORKS):
                    for si, stage in enumerate(recipes[recipe]):
                        key = "-".join((device, framework, recipe, stage))
                        file = cases[key]["file"]
                        with Image.open(OUT / file) as image:
                            if image.size != viewport:
                                raise ValueError("Screenshot viewport mismatch: " + key)
                            thumb = image.convert("RGB").resize(size, Image.Resampling.LANCZOS)
                        x = si * width
                        y = (ri * len(FRAMEWORKS) + fi) * height
                        sheet.paste(thumb, (x, y))
                        if expected is not None:
                            metrics = compare(thumb, expected.crop((x, y, x + width, y + height)))
                            area, local, diff = metrics
                            diff_sheet.paste(diff.point(lambda value: min(255, value * 4)), (x, y))
                            results.append(dict(key=key, changedArea=round(area, 5), maxPatchMean=round(local, 3),
                                                passed=area <= 0.006 and local <= 12))
                        figures.append(f'<figure><a href="{file}"><img loading="lazy" src="{file}" alt="{key}"></a>'
                                       f'<figcaption>{framework} · {stage}</figcaption></figure>')
                title = escape(f"{device} · {recipe}")
                reference = reference_html(manifest, recipe, device)
                sections.append(f'<section><h2>{title}</h2><p>{reference}</p><div>{"".join(figures)}</div></section>')
            sheet.save(OUT / "candidates" / (sheet_name + ".png"), optimize=True)
            if expected is not None:
                diff_sheet.save(OUT / (sheet_name + "-diff.png"))
    failures = [scene["key"] for scene in results if not scene["passed"]]
    status = "待审阅的截图基准" if args.record else f"{len(results)-len(failures)} / {len(results)} 个画面通过截图回归"
    (OUT / "comparison.json").write_text(json.dumps({
        "browser": capture["browser"], "candidateOnly": args.record, "cases": results, "failures": failures,
    }, indent=2) + "\n")
    (OUT / "index.html").write_text(
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
        '<title>Agent UI Kit 模板外观回归</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:2vw;color:#222}'
        'section>div{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(250px,100%),1fr));gap:14px}'
        'figure{margin:0}img{max-width:100%;height:auto}.reference{max-height:160px;vertical-align:middle;margin-right:1em}'
        'section{margin:2em 0}</style><h1>Agent UI Kit 模板外观回归</h1><p>' + status +
        ' · Chromium ' + escape(capture["browser"]) + '</p><p><a href="captures.json">布局测量</a> · '
        '<a href="comparison.json">截图差异</a></p>' + "".join(sections) + '</html>', encoding="utf-8")
    print(status)
    if failures:
        raise SystemExit("Visual regressions: " + ", ".join(failures))


if __name__ == "__main__":
    main()
