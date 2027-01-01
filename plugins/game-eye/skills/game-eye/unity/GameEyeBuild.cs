using System;
using UnityEditor;
using UnityEditor.Build.Reporting;

public static class GameEyeBuild
{
    public static void Build()
    {
        if (!System.IO.File.Exists("GameEye.scratch"))
            throw new InvalidOperationException("Run this builder in a Game Eye scratch project.");
        PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Disabled;
        var build = BuildPipeline.BuildPlayer(new BuildPlayerOptions {
            scenes = new[] { "Assets/Scenes/Delta.unity" },
            target = BuildTarget.WebGL,
            locationPathName = "Preview/Union",
            extraScriptingDefines = new[] { "GAME_EYE" }
        });
        if (build.summary.result != BuildResult.Succeeded || build.summary.totalErrors != 0)
            throw new InvalidOperationException("The Game Eye WebGL build failed.");
    }
}
