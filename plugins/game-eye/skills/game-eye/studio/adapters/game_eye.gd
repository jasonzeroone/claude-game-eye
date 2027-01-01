extends RefCounted

# Call from a debug build. Capture only the explicitly selected subtree.
static func capture(root: Node) -> Dictionary:
    assert(OS.is_debug_build())
    var rows := []
    var nodes := [root]
    while nodes.size():
        var node = nodes.pop_back()
        nodes.append_array(node.get_children())
        if node is MeshInstance3D and node.mesh and node.visible:
            var pose: Transform3D = node.transform
            var parent = node.get_parent_node_3d()
            while parent and not node.top_level:
                pose = parent.transform * pose
                if parent.top_level:
                    break
                parent = parent.get_parent_node_3d()
            var box: AABB = pose * node.get_aabb()
            var middle := box.get_center()
            rows.append({"id": str(node.name) + "#" + str(rows.size()),
                "center": [middle.x, middle.y, middle.z],
                "size": [box.size.x, box.size.y, box.size.z]})
    return {"engine": "Godot", "objects": rows}
