"""Makes a copy of the app in which FSRT can follow every call. The security logic stays as it is.

FSRT does not follow three harmless patterns of this code base, so in the copy:
1. the manifest names each handler where it is defined (src/index.js only passes them on);
2. the resolver class is imported directly (the app unwraps it, because the bundler can nest the default export);
3. Atlassian calls are made directly instead of inside the retry wrapper;
4. resolvers are defined with resolver.define directly (the app passes them through a licence gate that calls nothing).

Usage: python scan_view.py <replyproof/> <copy>
"""
import pathlib
import re
import shutil
import sys

app, copy = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
shutil.copytree(app / "src", copy / "src")
shutil.copy(app / "manifest.yml", copy / "manifest.yml")


def rewrite(path, pattern, replacement, expected):
    text = (copy / path).read_text(encoding="utf-8")
    text, n = re.subn(pattern, replacement, text)
    if n != expected:
        sys.exit(f"{path}: {pattern!r} matched {n} times, expected {expected}")
    (copy / path).write_text(text, encoding="utf-8")


index = (copy / "src/index.js").read_text(encoding="utf-8")
where = {name.strip(): module for names, module in re.findall(r"export \{([^}]*)\} from '\./([\w/-]+)\.js'", index) for name in names.split(",") if name.strip()}
rewrite("manifest.yml", r"handler: index\.(\w+)", lambda m: f"handler: {where[m.group(1)]}.{m.group(1)}", len(where))
rewrite("src/handlers/resolvers.js", r"import \* as resolverModule from '@forge/resolver';", "import Resolver from '@forge/resolver';", 1)
rewrite("src/handlers/resolvers.js", r"const Resolver = resolverModule[^\n]*\n", "", 1)
rewrite("src/forge/platform.js", r"withRetry\(\(\) => (asApp\(\)\.request\w+\(.*\))(?:, \{ method \})?\);", r"\1;", 4)
resolvers = (copy / "src/handlers/resolvers.js").read_text(encoding="utf-8").count("\ndefine('")
if resolvers == 0:
    sys.exit("src/handlers/resolvers.js: no define(' calls found")
rewrite("src/handlers/resolvers.js", r"\ndefine\('", "\nresolver.define('", resolvers)
print(f"{len(where)} handlers, {resolvers} resolvers")
