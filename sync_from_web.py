"""Copy the web version (door_cut_web) into the Android app's assets, offline-ready."""
import re
import shutil
import sys

W = sys.argv[1] if len(sys.argv) > 1 else "/home/claude/door_cut_web"
A = sys.argv[2] if len(sys.argv) > 2 else "/home/claude/door_cut_android/app/src/main/assets/www"

body = open(f"{W}/index.html", encoding="utf-8").read()
body = re.sub(r'<link rel="preconnect"[^>]*>\n', "", body)
body = re.sub(r'<link href="https://fonts.googleapis.com[^>]*>\n', "", body)
body = body.replace('import("./pdf.min.mjs")', 'import("./pdf.min.js")').replace('new URL("./pdf.worker.mjs"', 'new URL("./pdf.worker.js"')
assert "pdf.min.js" in body and "pdf.worker.js" in body and "fonts.googleapis" not in body
doc = ('<!doctype html>\n<html lang="fa"><head><meta charset="utf-8">\n'
       '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n'
       '<style>body{margin:0}</style></head><body>\n' + body + '\n</body></html>\n')
open(f"{A}/index.html", "w", encoding="utf-8").write(doc)
shutil.copy(f"{W}/cutsheet.js", f"{A}/cutsheet.js")
shutil.copy(f"{W}/pdf.min.mjs", f"{A}/pdf.min.js")
shutil.copy(f"{W}/pdf.worker.mjs", f"{A}/pdf.worker.js")
shutil.copy(f"{W}/pdf-lib.js", f"{A}/pdf-lib.js")
print("synced to", A)
