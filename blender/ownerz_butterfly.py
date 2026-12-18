"""Ownerz butterfly: lightweight metallic constellation asset for a Three.js hero.

Procedural Blender Python (headless). The silhouette follows the original
Ownerz logotype butterfly: four elongated silver outline loops, a slender
body and dotted antennae, extended with orbit rings and glowing nodes.
The logo itself is not redrawn; this is an abstract 3D companion asset.

Run:
  blender -b --python ownerz_butterfly.py

Outputs (paths relative to this script):
  ownerz-butterfly-preview.png   transparent-background Cycles preview
  ../public/ownerz-butterfly.glb small GLB for Three.js
"""

import math
import os

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
PREVIEW_PATH = os.path.join(HERE, "ownerz-butterfly-preview.png")
GLB_PATH = os.path.normpath(os.path.join(HERE, "..", "public", "ownerz-butterfly.glb"))


# ---------------------------------------------------------------- materials
def make_material(name, base, metallic=0.0, roughness=0.35, alpha=1.0,
                  emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*base, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Alpha"].default_value = alpha
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if alpha < 1.0:
        # Blender 4.2+ / 5.x alpha handling; harmless if the property differs.
        try:
            mat.surface_render_method = "DITHERED"
        except Exception:
            pass
        try:
            mat.blend_method = "BLEND"
        except Exception:
            pass
    return mat


SILVER = None
VIOLET_GLOW = None
CYAN_GLOW = None
MEMBRANE = None
RING = None


# ------------------------------------------------------------------ helpers
def ellipse_points(center, radius_x, radius_z, angle_deg, segments=48):
    """Points of a rotated ellipse in the XZ plane (y = 0)."""
    a = math.radians(angle_deg)
    ca, sa = math.cos(a), math.sin(a)
    pts = []
    for i in range(segments):
        t = 2.0 * math.pi * i / segments
        lx, lz = radius_x * math.cos(t), radius_z * math.sin(t)
        pts.append((center[0] + lx * ca - lz * sa,
                    0.0,
                    center[2] + lx * sa + lz * ca))
    return pts


def curve_object(name, points, bevel, material, closed=True):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = bevel
    curve.bevel_resolution = 3
    curve.resolution_u = 2
    spline = curve.splines.new("POLY")
    spline.points.add(len(points) - 1)
    for point, co in zip(spline.points, points):
        point.co = (*co, 1.0)
    spline.use_cyclic_u = closed
    obj = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(obj)
    if material:
        curve.materials.append(material)
    return obj


def membrane_object(name, points, center, material):
    """Flat fan mesh filling a wing loop; very light, double-sided in glTF."""
    verts = [tuple(center)] + [tuple(p) for p in points]
    faces = []
    n = len(points)
    for i in range(n):
        faces.append((0, 1 + i, 1 + (i + 1) % n))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    mesh.materials.append(material)
    return obj


def add_node(name, location, radius, material):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=radius,
                                          location=location)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(material)
    return obj


# -------------------------------------------------------------------- scene
def build():
    global SILVER, VIOLET_GLOW, CYAN_GLOW, MEMBRANE, RING
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()

    SILVER = make_material("OwnerzSilver", (0.82, 0.86, 0.95),
                           metallic=1.0, roughness=0.18)
    VIOLET_GLOW = make_material("OwnerzVioletGlow", (0.45, 0.30, 1.0),
                                metallic=0.2, roughness=0.3,
                                emission=(0.45, 0.30, 1.0), emission_strength=4.5)
    CYAN_GLOW = make_material("OwnerzCyanGlow", (0.35, 0.80, 1.0),
                              metallic=0.2, roughness=0.3,
                              emission=(0.35, 0.80, 1.0), emission_strength=4.0)
    MEMBRANE = make_material("OwnerzWingMembrane", (0.55, 0.60, 1.0),
                             metallic=0.1, roughness=0.25, alpha=0.10,
                             emission=(0.38, 0.28, 0.95), emission_strength=0.8)
    RING = make_material("OwnerzOrbitRing", (0.65, 0.70, 0.95),
                         metallic=1.0, roughness=0.25,
                         emission=(0.35, 0.40, 0.90), emission_strength=0.25)

    # Wings: four elongated outline loops, echoing the logotype butterfly.
    wings = [
        # name, center, radius_x, radius_z, tilt
        ("WingUpperRight", (1.02, 0, 0.72), 1.28, 0.40, 34),
        ("WingUpperLeft", (-1.02, 0, 0.72), 1.28, 0.40, -34),
        ("WingLowerRight", (0.92, 0, -0.70), 1.08, 0.36, -30),
        ("WingLowerLeft", (-0.92, 0, -0.70), 1.08, 0.36, 30),
    ]
    for name, center, rx, rz, tilt in wings:
        pts = ellipse_points(center, rx, rz, tilt)
        curve_object(name + "Outline", pts, bevel=0.026, material=SILVER)
        membrane_object(name + "Membrane", pts, center, MEMBRANE)
        # Glowing node at the far tip of each wing.
        tip = max(pts, key=lambda p: abs(p[0]))
        add_node(name + "Node", tip, 0.045, VIOLET_GLOW)

    # Slender tapered body along Z.
    bpy.ops.mesh.primitive_cone_add(vertices=24, radius1=0.014, radius2=0.075,
                                    depth=1.9, location=(0, 0, -0.05))
    body = bpy.context.active_object
    body.name = "Body"
    body.data.materials.append(SILVER)

    # Head + dotted antennae.
    add_node("Head", (0, 0, 0.98), 0.075, SILVER)
    for side, sign in (("Right", 1), ("Left", -1)):
        pts = [(0, 0, 1.02),
               (sign * 0.16, 0, 1.30),
               (sign * 0.34, 0, 1.48)]
        curve_object("Antenna" + side, pts, bevel=0.014, material=SILVER,
                     closed=False)
        add_node("Antenna" + side + "Node", pts[-1], 0.04, CYAN_GLOW)

    # Orbit rings around the butterfly, tilted like the cosmic artwork.
    rings = [
        ("OrbitRingA", 2.35, (math.radians(78), 0, math.radians(-18))),
        ("OrbitRingB", 2.05, (math.radians(102), 0, math.radians(24))),
        ("OrbitRingC", 1.72, (math.radians(64), 0, math.radians(52))),
    ]
    for name, radius, rotation in rings:
        bpy.ops.mesh.primitive_torus_add(major_radius=radius, minor_radius=0.011,
                                         major_segments=96, minor_segments=8,
                                         location=(0, 0, 0), rotation=rotation)
        ring = bpy.context.active_object
        ring.name = name
        ring.data.materials.append(RING)

    # A few constellation nodes riding the outer ring.
    for i, angle in enumerate((25, 140, 215, 320)):
        a = math.radians(angle)
        loc = (2.35 * math.cos(a), 0.55 * math.sin(a), 0.62 * math.sin(a))
        add_node("ConstellationNode%d" % i, loc, 0.035,
                 CYAN_GLOW if i % 2 else VIOLET_GLOW)


def setup_render():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1000
    scene.render.resolution_y = 1000
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = PREVIEW_PATH

    world = bpy.data.worlds.new("OwnerzWorld")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.01, 0.015, 0.05, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.6

    bpy.ops.object.camera_add(location=(0.6, -8.2, 0.7))
    camera = bpy.context.active_object
    direction = Vector((0, 0, 0.1)) - camera.location
    camera.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    camera.data.lens = 55
    scene.camera = camera

    def light(name, kind, location, energy, color):
        data = bpy.data.lights.new(name, kind)
        data.energy = energy
        data.color = color
        obj = bpy.data.objects.new(name, data)
        obj.location = location
        bpy.context.collection.objects.link(obj)
        return obj

    key = light("KeyLight", "AREA", (-3.5, -4.5, 4.0), 900, (0.9, 0.95, 1.0))
    key.data.shape = "DISK"
    key.data.size = 4.0
    key.rotation_euler = (Vector((0, 0, 0)) - key.location).to_track_quat("-Z", "Y").to_euler()
    light("VioletRim", "POINT", (4.0, 2.5, 2.0), 260, (0.5, 0.35, 1.0))
    light("CyanFill", "POINT", (-4.0, -2.0, -2.0), 140, (0.35, 0.75, 1.0))


def export_glb():
    # Convert curves to meshes so glTF carries real geometry, then export
    # only the asset (no camera/lights).
    bpy.ops.object.select_all(action="DESELECT")
    for obj in list(bpy.data.objects):
        if obj.type == "CURVE":
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
            bpy.ops.object.convert(target="MESH")
            obj.select_set(False)
    for obj in bpy.data.objects:
        obj.select_set(obj.type == "MESH")
    os.makedirs(os.path.dirname(GLB_PATH), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=GLB_PATH, export_format="GLB",
                              use_selection=True, export_apply=True)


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
    build()
    setup_render()
    bpy.ops.render.render(write_still=True)
    export_glb()
    print("OWNERZ_BUTTERFLY_TRIANGLES", triangle_count())
    print("OWNERZ_BUTTERFLY_PREVIEW", PREVIEW_PATH)
    print("OWNERZ_BUTTERFLY_GLB", GLB_PATH)
