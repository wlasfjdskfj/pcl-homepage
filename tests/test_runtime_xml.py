#!/usr/bin/env python3
"""用 Python 标准 XML 解析器严格校验中间件组装后的 XAML 可解析、无残留占位符。"""
import json
import re
import shutil
import subprocess
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WRAPPER_NS = (
    'xmlns:local="clr-namespace:PCL;assembly=Plain Craft Launcher 2" '
    'xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"'
)


class RuntimeXamlXmlTest(unittest.TestCase):
    def test_rendered_home_and_panel_are_well_formed_xml(self):
        node = shutil.which("node") or shutil.which("node.exe")
        if not node:
            self.skipTest("未找到 Node.js")
        p = subprocess.run(
            [node, "tests/render-samples.mjs"],
            cwd=str(ROOT), capture_output=True, text=True,
            encoding="utf-8", errors="replace", timeout=30,
        )
        self.assertEqual(p.returncode, 0, p.stderr)
        data = json.loads(p.stdout)
        self.assertEqual(set(data), {"home", "panel"})

        for name, frag in data.items():
            with self.subTest(page=name):
                self.assertIsNone(re.search(r"__[A-Z][A-Z0-9_]*__", frag))
                root = ET.fromstring(f"<Root {WRAPPER_NS}>{frag}</Root>")
                values = [v for el in root.iter() for v in el.attrib.values()]
                if name == "home":
                    # 输入的原始字符串包含 &、"、$&，经 XML 解析后应完整还原且不改写
                    self.assertIn('A&B "测试" $&', values)
                    self.assertTrue(any("今天是 圣诞节！" in v for v in values), values[:20])
                else:
                    datas = [el.attrib["Data"] for el in root.iter()
                             if el.tag.endswith("CustomEvent") and "Data" in el.attrib]
                    # &#xA; 在 XML 解析后应成为真正换行，且弹窗标题与正文分隔符存在
                    egg_datas = [d for d in datas if "|" in d and "\n" in d and "&#xA;" not in d]
                    self.assertTrue(egg_datas, datas)


if __name__ == "__main__":
    unittest.main()
