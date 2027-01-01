using UnrealBuildTool;

public class GameEye : ModuleRules
{
    public GameEye(ReadOnlyTargetRules target) : base(target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        if (target.bBuildEditor) PrivateDependencyModuleNames.AddRange(new string[] {
            "MaterialEditor", "UnrealEd", "AssetRegistry", "BlueprintGraph", "Slate", "ToolMenus", "InputCore"
        });
        PrivateDependencyModuleNames.AddRange(new string[] {
            "Core", "CoreUObject", "Engine", "Json", "UMG", "SlateCore",
            "NavigationSystem", "RHI", "RenderCore", "AIModule"
        });
    }
}
