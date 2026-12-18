"""Ownerz butterfly v2: faithful to the original logo silhouette.

Ethan rejected v1 (filled membranes + orbit rings read as an atom and covered
the landing). V2 rebuilds only what the logo shows:
  - two large oval outline loops on the left (upper and lower)
  - one sweeping curved right upper wing stroke with a hooked tip
  - slim diagonal metallic body, two antennae with small ball tips
  - bright silver/chrome tapered tube strokes, nothing filled, no rings

Geometry is bevelled Bezier curves (per-point radius gives the taper),
converted to meshes, grouped under WingL/WingR empties pivoted on the body
axis, with a keyframed Flap cycle (frames 1-48 at 24 fps) for Three.js
scroll scrubbing.

Run:
  blender -b --python ownerz_butterfly_v2.py

Outputs:
  ownerz-butterfly-v2-contact.png   frames 1/12/24/36 on dark navy
  ownerz-butterfly-v2-hero.png      single hero render, frame 1
  ../public/ownerz-butterfly-v2.glb
"""

import json
import math
import os
import struct

import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
CONTACT_PATH = os.path.join(HERE, "ownerz-butterfly-v2-contact.png")
HERO_PATH = os.path.join(HERE, "ownerz-butterfly-v2-hero.png")
GLB_PATH = os.path.normpath(
    os.path.join(HERE, "..", "public", "ownerz-butterfly-v2.glb"))

FPS = 24
FRAME_START = 1
FRAME_END = 48
FLAP_KEYS = [(1, 0.0), (12, 34.0), (24, 58.0), (36, 34.0), (48, 0.0)]
CONTACT_FRAMES = [1, 12, 24, 36]

# Body runs diagonally like the logo: head up-right, tail down-left.
BODY_TOP = Vector((0.10, 0.62, 0.06))
BODY_TAIL = Vector((-0.52, -1.55, 0.06))
BODY_AXIS = (BODY_TAIL - BODY_TOP).normalized()
WING_PIVOT = Vector((-0.05, 0.05, 0.0))


def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()
    for datablocks in (bpy.data.curves, bpy.data.meshes, bpy.data.materials,
                       bpy.data.cameras, bpy.data.lights):
        for block in list(datablocks):
            if block.users == 0:
                datablocks.remove(block)


def chrome_material():
    mat = bpy.data.materials.new("OwnerzChrome")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (0.93, 0.95, 1.0, 1.0)
    bsdf.inputs["Metallic"].default_value = 1.0
    bsdf.inputs["Roughness"].default_value = 0.16
    # Slight emission keeps the silver readable in Three.js without an
    # environment map; the silhouette must stay bright on dark navy.
    bsdf.inputs["Emission Color"].default_value = (0.55, 0.62, 0.78, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.22
    return mat


def make_stroke(name, points, radii, bevel, material, cyclic=False):
    """Tapered tube along a Bezier curve through `points` (Vector list)."""
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = bevel
    curve.bevel_resolution = 3
    curve.resolution_u = 5
    curve.use_fill_caps = True
    spline = curve.splines.new("BEZIER")
    spline.bezier_points.add(len(points) - 1)
    for bp, point, radius in zip(spline.bezier_points, points, radii):
        bp.co = point
        bp.radius = radius
        bp.handle_left_type = "AUTO"
        bp.handle_right_type = "AUTO"
    spline.use_cyclic_u = cyclic
    obj = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(obj)
    curve.materials.append(material)
    return obj


def ellipse_points(center, axis_u, a, b, count=8):
    """Points around a tilted ellipse; index 0 is the far (tip) end."""
    u = Vector(axis_u).normalized()
    v = Vector((-u.y, u.x, 0.0))
    points = []
    for i in range(count):
        t = 2.0 * math.pi * i / count
        points.append(center + a * math.cos(t) * u + b * math.sin(t) * v)
    return points


def loop_radii(count=8):
    """Thick at the outer tip (index 0), thin where the loop meets the body."""
    radii = []
    for i in range(count):
        t = 2.0 * math.pi * i / count
        radii.append(1.05 + 0.75 * math.cos(t))  # 1.8 tip -> 0.3 body side
    return radii


def build_butterfly(material):
    parts = {"left": [], "right": [], "body": []}

    # Left upper loop: big tilted oval, tip up-left.
    upper = ellipse_points(Vector((-1.25, 0.72, 0.0)), (-0.72, 0.69, 0), 1.35, 0.62)
    parts["left"].append(make_stroke(
        "WingLeftUpperLoop", upper, loop_radii(), 0.046, material, cyclic=True))

    # Left lower loop: oval sweeping down-left.
    lower = ellipse_points(Vector((-1.28, -0.95, 0.0)), (-0.78, -0.63, 0), 1.30, 0.55)
    parts["left"].append(make_stroke(
        "WingLeftLowerLoop", lower, loop_radii(), 0.046, material, cyclic=True))

    # Right wing: one sweeping stroke rising to a hooked, pointed tip.
    sweep = [Vector(p) for p in (
        (0.02, 0.18, 0.02), (0.55, 0.78, 0.02), (1.25, 1.30, 0.02),
        (1.95, 1.54, 0.02), (2.30, 1.24, 0.02), (1.98, 0.58, 0.02))]
    parts["right"].append(make_stroke(
        "WingRightSweep", sweep, [0.45, 0.75, 1.1, 1.45, 1.05, 0.12],
        0.052, material))

    # Slim diagonal body: spindle profile, pointed tail.
    body = [Vector(p) for p in (
        (0.10, 0.62, 0.06), (0.02, 0.15, 0.06), (-0.14, -0.45, 0.06),
        (-0.34, -1.05, 0.06), (-0.52, -1.55, 0.06))]
    parts["body"].append(make_stroke(
        "Body", body, [0.32, 0.95, 1.18, 0.72, 0.06], 0.085, material))

    # Thin companion stroke below the body, as in the logo.
    parts["body"].append(make_stroke(
        "BodyStroke",
        [Vector((-0.20, -0.42, 0.03)), Vector((-0.34, -0.95, 0.03)),
         Vector((-0.44, -1.38, 0.03))],
        [0.5, 0.8, 0.1], 0.020, material))

    # Antennae with ball tips.
    for name, pts in (
            ("AntennaLeft", [(0.06, 0.58, 0.06), (-0.05, 0.95, 0.06),
                             (-0.22, 1.18, 0.06)]),
            ("AntennaRight", [(0.10, 0.58, 0.06), (0.28, 0.92, 0.06),
                              (0.45, 1.10, 0.06)])):
        parts["body"].append(make_stroke(
            name, [Vector(p) for p in pts], [0.9, 0.7, 0.45], 0.022, material))
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=20, ring_count=14, radius=0.052, location=pts[-1])
        ball = bpy.context.active_object
        ball.name = name + "Ball"
        ball.data.materials.append(material)
        parts["body"].append(ball)

    return parts


def convert_curves_to_meshes():
    bpy.ops.object.select_all(action="DESELECT")
    for obj in list(bpy.data.objects):
        if obj.type == "CURVE":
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
    bpy.context.view_layer.update()
    obj.parent = parent
    obj.matrix_parent_inverse = parent.matrix_world.inverted()


def group_parts(parts):
    root = make_empty("OwnerzButterfly")
    wing_l = make_empty("WingL", location=WING_PIVOT, parent=root)
    wing_r = make_empty("WingR", location=WING_PIVOT, parent=root)
    body_group = make_empty("BodyGroup", parent=root)
    for obj in parts["left"]:
        parent_object(obj, wing_l)
    for obj in parts["right"]:
        parent_object(obj, wing_r)
    for obj in parts["body"]:
        parent_object(obj, body_group)
    return root, wing_l, wing_r, body_group


def animate(root, wing_l, wing_r):
    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.frame_start = FRAME_START
    scene.frame_end = FRAME_END

    # Flap around the diagonal body axis; wings fold toward the viewer.
    # Left wing needs the negative angle, right wing positive (mirror).
    for wing, sign in ((wing_l, -1.0), (wing_r, 1.0)):
        wing.rotation_mode = "AXIS_ANGLE"
        for frame, degrees in FLAP_KEYS:
            wing.rotation_axis_angle = (
                sign * math.radians(degrees),
                BODY_AXIS.x, BODY_AXIS.y, BODY_AXIS.z)
            wing.keyframe_insert(data_path="rotation_axis_angle", frame=frame)

    # Gentle root bob, counter-phased to the flap.
    bob_keys = [(1, 0.0), (12, 0.045), (24, 0.09), (36, 0.045), (48, 0.0)]
    for frame, y in bob_keys:
        root.location = (0.0, y, 0.0)
        root.keyframe_insert(data_path="location", frame=frame)

    for obj in (root, wing_l, wing_r):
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


def setup_render():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    scene.render.film_transparent = False

    world = bpy.data.worlds.new("OwnerzNavy") if not scene.world else scene.world
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.008, 0.012, 0.045, 1.0)
    bg.inputs[1].default_value = 0.7

    cam_data = bpy.data.cameras.new("Camera")
    cam_data.lens = 42
    camera = bpy.data.objects.new("Camera", cam_data)
    camera.location = (0.05, 0.0, 7.9)
    bpy.context.collection.objects.link(camera)
    scene.camera = camera

    def area_light(name, location, energy, color, size=4.0):
        data = bpy.data.lights.new(name, "AREA")
        data.energy = energy
        data.color = color
        data.shape = "DISK"
        data.size = size
        obj = bpy.data.objects.new(name, data)
        obj.location = location
        bpy.context.collection.objects.link(obj)
        direction = Vector((0, 0, 0)) - Vector(location)
        obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        return obj

    area_light("KeyLight", (3.5, 4.5, 6.0), 900, (1.0, 0.98, 0.95))
    area_light("RimLight", (-5.5, 2.0, 3.5), 650, (0.62, 0.78, 1.0))
    area_light("FillLight", (0.0, -1.0, 7.5), 350, (0.85, 0.90, 1.0), size=6.0)


def render_frame(frame, path, resolution):
    scene = bpy.context.scene
    scene.frame_set(frame)
    scene.render.resolution_x = resolution
    scene.render.resolution_y = resolution
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def render_contact_sheet():
    frame_paths = []
    for frame in CONTACT_FRAMES:
        path = os.path.join(HERE, "_v2_frame_%02d.png" % frame)
        render_frame(frame, path, 480)
        frame_paths.append(path)

    images = [bpy.data.images.load(p) for p in frame_paths]
    width, height = images[0].size
    sheet = bpy.data.images.new("OwnerzV2Contact", width * 2, height * 2,
                                alpha=False)
    pixels = [0.0] * (width * 2 * height * 2 * 4)
    for index, image in enumerate(images):
        src = list(image.pixels)
        col, row = index % 2, 1 - index // 2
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


def merge_animations_into_one_clip(path, clip_name):
    """Blender exports one glTF animation per animated object; Three.js
    scroll scrubbing wants a single clip, so concatenate channels/samplers."""
    with open(path, "rb") as handle:
        data = handle.read()
    json_length, _json_type = struct.unpack("<II", data[12:20])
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
        handle.write(struct.pack("<II", len(encoded), 0x4E4F534A))
        handle.write(encoded)
        handle.write(rest)


def export_glb():
    bpy.context.scene.frame_set(FRAME_START)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in bpy.data.objects:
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


def main():
    clear_scene()
    material = chrome_material()
    parts = build_butterfly(material)
    convert_curves_to_meshes()
    root, wing_l, wing_r, _body = group_parts(parts)
    animate(root, wing_l, wing_r)
    setup_render()
    render_frame(FRAME_START, HERO_PATH, 900)
    render_contact_sheet()
    export_glb()
    print("OWNERZ_V2_DONE glb=%s bytes=%d" % (GLB_PATH, os.path.getsize(GLB_PATH)))


if __name__ == "__main__":
    main()
