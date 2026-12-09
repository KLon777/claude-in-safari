# dmgbuild settings, called from tools/build_release.sh:
#   dmgbuild -s tools/dmg/settings.py -D stage=DIR -D res=DIR -D wizard="Sign with my certificate" "Claude in Safari" OUT.dmg
import os

stage = defines["stage"]  # noqa: F821
res = defines["res"]  # noqa: F821
wizard = defines["wizard"] + ".app"  # noqa: F821  (the wizard's file name depends on the language)

format = "UDZO"
filesystem = "HFS+"
files = [os.path.join(stage, n) for n in (wizard, "Claude in Safari.app", "README.txt")]
symlinks = {"Applications": "/Applications"}
# no hide_extensions: dmgbuild would run SetFile -a E and put com.apple.FinderInfo on the .app bundles, which breaks codesign --verify --strict
background = os.path.join(res, "background.tiff")
show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False
window_rect = ((200, 80), (660, 552))
default_view = "icon-view"
show_icon_preview = False
icon_size = 72
text_size = 12
arrange_by = None
label_pos = "bottom"
icon_locations = {
    wizard: (104, 140),
    "Claude in Safari.app": (104, 276),
    "Applications": (228, 276),
    "README.txt": (104, 392),
}
