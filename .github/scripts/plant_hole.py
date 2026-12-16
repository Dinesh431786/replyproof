"""Plants two known security holes in a copy of the app, to prove that the scanner can see into this code base.

Usage: python plant_hole.py <copy of replyproof/>
Both call Jira as the app without checking the user first: one from a screen, one from a Rovo action.
"""
import pathlib
import sys

handlers = pathlib.Path(sys.argv[1]) / "src" / "handlers"
HOLE = "(await asApp().requestJira(route`/rest/api/3/issue/${%s}`)).json()"
IMPORT = "import { asApp, route } from '@forge/api';\n"


def edit(name, old, new):
    path = handlers / name
    text = path.read_text(encoding="utf-8")
    if text.count(old) != 1:
        sys.exit(f"{name}: expected exactly one {old!r}")
    path.write_text(IMPORT + text.replace(old, new), encoding="utf-8")


edit("resolvers.js", "export const resolverHandler", "resolver.define('planted', async ({ payload }) => " + HOLE % "payload.key" + ");\n\nexport const resolverHandler")
edit("actions.js", "export const actionCheckReply = (payload, context) =>", "export const actionCheckReply = async (payload) => " + HOLE % "payload.ticketKey" + ";\nexport const unused = (payload, context) =>")
