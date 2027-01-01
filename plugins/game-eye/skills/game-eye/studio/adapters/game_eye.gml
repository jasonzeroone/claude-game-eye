// Development script only. Call game_eye_capture(100) from a debug room.
function game_eye_capture(_pixels_per_meter) {
    if (!debug_mode) return undefined;
    var _objects = [];
    with (all) {
        if (visible && sprite_index != -1) {
            var _row = {
                id: object_get_name(object_index) + "#" + string(id),
                center: [(bbox_right + bbox_left) * 0.5, -(bbox_bottom + bbox_top) * 0.5, 0],
                size: [max(0, bbox_right - bbox_left), max(0, bbox_bottom - bbox_top), 0]
            };
            array_push(_objects, _row);
        }
    }
    return json_stringify({engine: "GameMaker", unitsPerMeter: _pixels_per_meter, objects: _objects});
}
