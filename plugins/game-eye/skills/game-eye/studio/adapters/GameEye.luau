-- Studio-only ModuleScript. Returns JSON to the local caller.
return function(root, studsPerMeter)
    assert(game:GetService("RunService"):IsStudio(), "Game Eye requires Studio")
    local objects = {}
    for _, p in ipairs(root:GetDescendants()) do
        if p:IsA("BasePart") then
            local cf, size = p.CFrame, p.Size
            local bounds = cf.RightVector:Abs() * size.X + cf.UpVector:Abs() * size.Y + cf.LookVector:Abs() * size.Z
            local c = p.Position
            table.insert(objects, {id=p.Name.."#"..tostring(#objects + 1),
                center={c.X,c.Y,c.Z}, size={bounds.X,bounds.Y,bounds.Z}, solid=p.CanCollide})
        end
    end
    return game:GetService("HttpService"):JSONEncode({
        engine="Roblox", objects=objects, unitsPerMeter=studsPerMeter or 1
    })
end
