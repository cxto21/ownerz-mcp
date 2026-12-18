"""Ownerz butterfly with a real keyframed flap cycle, for Three.js scroll scrubbing.

Reuses ownerz_butterfly.build() geometry/materials, then:
  - groups each side's wings under WingL / WingR empties pivoted on the body axis
  - keyframes a 48-frame flap cycle at 24 fps (open -> closed/up -> open, Bezier)
  - adds slight root bob/pitch, antenna lag, and slow orbital-ring rotation
  - renders a 4-frame contact sheet (open, mid, closed, mid) on dark background
  - exports a GLB whose single scene animation Three.js can scrub with scroll

Run:
  blender -b --python ownerz_butterfly_animated.py

Outputs:
  ownerz-butterfly-flap-contact.png
  ../public/ownerz-butterfly-animated.glb
"""

import importlib.util
import math
import os

import bpy
from mathutils import Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
CONTACT_PATH = os.path.join(HERE, "ownerz-butterfly-flap-contact.png")
GLB_PATH = os.path.normpath(
    os.path.join(HERE, "..", "public", "ownerz-butterfly-animated.glb"))

FPS = 24
FRAME_START = 1
FRAME_END = 48
# (frame, wing fold degrees) open -> closed/up -> open
FLAP_KEYS = [(1, 0.0), (12, 38.0), (24, 68.0), (36, 38.0), (48, 0.0)]
CONTACT_FRAMES = [1, 12, 24, 36]


def load_base():
    spec = importlib.util.spec_from_file_location(
        "ownerz_butterfly", os.path.join(HERE, "ownerz_butterfly.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def convert_curves_to_meshes():
    bpy.ops.object.select_all(action="DESELECT")
    for obj in list(bpy.data.objects):
        if obj.type == "CURVE":
            obj.data.bevel_resolution = 2
            obj.data.resolution_u = 1
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
            bpy.ops.object.convert(target="MESH")
            obj.select_set(False)


def make_empty(name, location=(0, 0, 0), parent=None):
    empty = bpy.data.objects.new(name, None)
    empty.empty_display_type = "PLAIN_AXES"
    empty.empty_display_size = 0.25
    empty.location = location
    bpy.context.collection.objects.link(empty)
    if parent:
        parent_object(empty, parent)
    return empty


def parent_object(obj, parent):
    """Parent while preserving the object's world transform."""
    bpy.context.view_layer.update()
    obj.parent = parent
    obj.matrix_parent_inverse = parent.matrix_world.inverted()


def group_objects():
    root = make_empty("OwnerzButterfly")
    wing_l = make_empty("WingL", parent=root)   # pivot on the body axis (Z)
    wing_r = make_empty("WingR", parent=root)
    body_group = make_empty("BodyGroup", parent=root)
    rings_group = make_empty("OrbitRings", parent=root)
    antenna_l = make_empty("AntennaL", location=(0, 0, 1.02), parent=body_group)
    antenna_r = make_empty("AntennaR", location=(0, 0, 1.02), parent=body_group)

    for obj in list(bpy.data.objects):
        name = obj.name
        if obj.type != "MESH":
            continue
        if "Left" in name and name.startswith("Wing"):
            parent_object(obj, wing_l)
        elif "Right" in name and name.startswith("Wing"):
            parent_object(obj, wing_r)
        elif name.startswith("AntennaLeft"):
            parent_object(obj, antenna_l)
        elif name.startswith("AntennaRight"):
            parent_object(obj, antenna_r)
        elif name.startswith("OrbitRing") or name.startswith("ConstellationNode"):
            parent_object(obj, rings_group)
        else:  # Body, Head
            parent_object(obj, body_group)
    return root, wing_l, wing_r, antenna_l, antenna_r, rings_group


def keyframe(obj, data_path, frame, index=-1):
    obj.keyframe_insert(data_path=data_path, frame=frame, index=index)


def animate(root, wing_l, wing_r, antenna_l, antenna_r, rings_group):
    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.frame_start = FRAME_START
    scene.frame_end = FRAME_END

    # Wing flap: rotate each wing group around the body axis (Z).
    for frame, degrees in FLAP_KEYS:
        angle = math.radians(degrees)
        wing_r.rotation_euler = (0, 0, angle)
        wing_l.rotation_euler = (0, 0, -angle)
        keyframe(wing_r, "rotation_euler", frame)
        keyframe(wing_l, "rotation_euler", frame)

    # Root bob + pitch, counter-phased to the flap (rises as wings close).
    bob_keys = [(1, 0.0, 0.0), (12, 0.05, -1.5), (24, 0.10, -3.0),
                (36, 0.05, -1.5), (48, 0.0, 0.0)]
    for frame, z, pitch_deg in bob_keys:
        root.location = (0, 0, z)
        root.rotation_euler = (math.radians(pitch_deg), 0, 0)
        keyframe(root, "location", frame)
        keyframe(root, "rotation_euler", frame)

    # Antenna lag: delayed, smaller sway trailing the wing cycle.
    lag_keys = [(1, 0.0), (16, -6.0), (28, -10.0), (40, -4.0), (48, 0.0)]
    for frame, degrees in lag_keys:
        for antenna, sign in ((antenna_l, -1), (antenna_r, 1)):
            antenna.rotation_euler = (math.radians(degrees),
                                      0, math.radians(sign * degrees * 0.4))
            keyframe(antenna, "rotation_euler", frame)

    # Orbital rings: slow continuous rotation over the cycle.
    rings_group.rotation_euler = (0, 0, 0)
    keyframe(rings_group, "rotation_euler", FRAME_START)
    rings_group.rotation_euler = (0, 0, math.radians(45))
    keyframe(rings_group, "rotation_euler", FRAME_END)

    # Smooth Bezier everywhere (Blender default, set explicitly).
    for obj in (root, wing_l, wing_r, antenna_l, antenna_r, rings_group):
        if not obj.animation_data or not obj.animation_data.action:
            continue
        action = obj.animation_data.action
        fcurves = []
        if hasattr(action, "fcurves"):
            fcurves = list(action.fcurves)
        else:  # Blender 4.4+/5.x layered actions
            for layer in action.layers:
                for strip in layer.strips:
                    channelbag = getattr(strip, "channelbag", None)
                    if callable(channelbag):
                        channelbag = channelbag(obj.animation_data.action_slot)
                    if channelbag is not None and hasattr(channelbag, "fcurves"):
                        fcurves.extend(channelbag.fcurves)
        for fcurve in fcurves:
            for point in fcurve.keyframe_points:
                point.interpolation = "BEZIER"
                point.handle_left_type = "AUTO_CLAMPED"
                point.handle_right_type = "AUTO_CLAMPED"


def setup_render(base):
    base.setup_render()  # camera, lights, dark world
    scene = bpy.context.scene
    # EEVEE/Workbench need a GPU/EGL context this headless VM lacks,
    # so the contact sheet uses fast low-sample Cycles instead.
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 16
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 440
    scene.render.resolution_y = 440
    scene.render.film_transparent = False
    scene.world.node_tree.nodes["Background"].inputs[0].default_value = (
        0.008, 0.012, 0.045, 1)
    scene.world.node_tree.nodes["Background"].inputs[1].default_value = 1.0


def render_contact_sheet():
    scene = bpy.context.scene
    frame_paths = []
    for frame in CONTACT_FRAMES:
        scene.frame_set(frame)
        path = os.path.join(HERE, "_flap_frame_%02d.png" % frame)
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        frame_paths.append(path)

    images = [bpy.data.images.load(p) for p in frame_paths]
    width, height = images[0].size
    sheet = bpy.data.images.new("OwnerzFlapContact", width * 2, height * 2,
                                alpha=False)
    pixels = [0.0] * (width * 2 * height * 2 * 4)
    for index, image in enumerate(images):
        src = list(image.pixels)
        col, row = index % 2, 1 - index // 2  # first frame top-left
        for y in range(height):
            src_start = y * width * 4
            dst_start = ((row * height + y) * width * 2 + col * width) * 4
            pixels[dst_start:dst_start + width * 4] = src[src_start:src_start + width * 4]
    sheet.pixels = pixels
    sheet.filepath_raw = CONTACT_PATH
    sheet.file_format = "PNG"
    sheet.save()
    for path in frame_paths:
        os.remove(path)


def export_glb():
    bpy.context.scene.frame_set(FRAME_START)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in bpy.data.objects:
        # Export asset + animation empties; never camera/lights.
        obj.select_set(obj.type in ("MESH", "EMPTY"))
    os.makedirs(os.path.dirname(GLB_PATH), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=GLB_PATH,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_animations=True,
        export_animation_mode="SCENE",
        export_frame_range=True,
        export_force_sampling=True,
    )
    merge_animations_into_one_clip(GLB_PATH, "Flap")


def merge_animations_into_one_clip(path, clip_name):
    """Blender exports one glTF animation per animated object; Three.js scroll
    scrubbing wants a single clip, so concatenate channels/samplers."""
    import json
    import struct

    with open(path, "rb") as handle:
        data = handle.read()
    json_length, json_type = struct.unpack("<II", data[12:20])
    gltf = json.loads(data[20:20 + json_length])
    animations = gltf.get("animations", [])
    if len(animations) <= 1:
        if animations:
            animations[0]["name"] = clip_name
    else:
        channels, samplers = [], []
        for animation in animations:
            offset = len(samplers)
            samplers.extend(animation["samplers"])
            for channel in animation["channels"]:
                channel = dict(channel)
                channel["sampler"] += offset
                channels.append(channel)
        gltf["animations"] = [{"name": clip_name, "channels": channels,
                               "samplers": samplers}]
    encoded = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    encoded += b" " * (-len(encoded) % 4)
    rest = data[20 + json_length:]
    total = 12 + 8 + len(encoded) + len(rest)
    with open(path, "wb") as handle:
        handle.write(struct.pack("<III", 0x46546C67, 2, total))
        handle.write(struct.pack("<II", len(encoded), json_type))
        handle.write(encoded)
        handle.write(rest)


def triangle_count():
    total = 0
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        mesh = obj.evaluated_get(depsgraph).to_mesh()
        mesh.calc_loop_triangles()
        total += len(mesh.loop_triangles)
    return total


if __name__ == "__main__":
    base = load_base()
    base.build()
    convert_curves_to_meshes()
    groups = group_objects()
    animate(*groups)
    setup_render(base)
    render_contact_sheet()
    export_glb()
    print("OWNERZ_FLAP_TRIANGLES", triangle_count())
    print("OWNERZ_FLAP_CONTACT", CONTACT_PATH)
    print("OWNERZ_FLAP_GLB", GLB_PATH)
