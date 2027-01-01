#include "CoreMinimal.h"
#if WITH_EDITOR && WITH_DEV_AUTOMATION_TESTS
#include "Misc/AutomationTest.h"
#include "Editor.h"
#include "EngineUtils.h"
#include "Framework/Docking/TabManager.h"
#include "Widgets/Docking/SDockTab.h"
#include "Engine/Blueprint.h"
#include "Engine/BlueprintGeneratedClass.h"
#include "Kismet2/KismetEditorUtilities.h"
#include "EdGraph/EdGraph.h"
#include "GameEyeSystems.h"
#include "GameEyeGraphs.h"

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FGameEyeEditorCheck,"GameEye.Editor.Navigation",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FGameEyeEditorCheck::RunTest(const FString& Parameters)
{
    const FName Id(TEXT("GameEye"));
    if(!TestTrue(TEXT("Game Eye tab registered"),FGlobalTabmanager::Get()->HasTabSpawner(Id))) return false;
    const bool WasOpen=FGlobalTabmanager::Get()->FindExistingLiveTab(Id).IsValid();
    auto Tab=FGlobalTabmanager::Get()->TryInvokeTab(Id);
    TestTrue(TEXT("Game Eye panel opened"),Tab.IsValid());
    if(Tab.IsValid()&&!WasOpen) Tab->RequestCloseTab();

    auto* BP=FKismetEditorUtilities::CreateBlueprint(AActor::StaticClass(),GetTransientPackage(),
        MakeUniqueObjectName(GetTransientPackage(),UBlueprint::StaticClass(),TEXT("EyeFixture")),BPTYPE_Normal,
        UBlueprint::StaticClass(),UBlueprintGeneratedClass::StaticClass());
    if(!TestNotNull(TEXT("Transient Blueprint"),BP)) return false;
    TArray<UEdGraph*> All;
    BP->GetAllGraphs(All);
    if(!TestTrue(TEXT("Graph available"),All.Num()>0)) return false;
    auto* Function=AActor::StaticClass()->FindFunctionByName(TEXT("K2_GetActorLocation"));
    if(!TestNotNull(TEXT("Actor C++ function"),Function)) return false;
    auto* Call=NewObject<UK2Node_CallFunction>(All[0]);
    Call->CreateNewGuid();
    Call->SetFromFunction(Function);
    All[0]->AddNode(Call,false,false);
    Call->AllocateDefaultPins();
    auto Asset=MakeShared<FJsonObject>();
    GameEye::Graphs::FBudget Budget;
    GameEye::Graphs::Export(BP,All,Asset,Budget);
    TestTrue(TEXT("Graph metadata recorded"),Asset->GetArrayField(TEXT("flowGraphs")).Num()>0);
    TestTrue(TEXT("Graph nodes recorded"),Budget.Nodes<25000);
    TestTrue(TEXT("Dependencies list exported"),Asset->HasField(TEXT("dependencies")));
    bool Found=false;
    for(const auto& Graph:Asset->GetArrayField(TEXT("flowGraphs")))
        for(const auto& Item:Graph->AsObject()->GetArrayField(TEXT("nodes")))
        {
            FString Path;
            if(Item->AsObject()->TryGetStringField(TEXT("native"),Path)&&Path==Function->GetPathName())
                Found=true;
        }
    TestTrue(TEXT("Blueprint call links to native function"),Found);
    if(UClass* Type=FindObject<UClass>(nullptr,TEXT("/Script/GameplayAbilities.AbilitySystemComponent")))
    {
        auto* Component=NewObject<UActorComponent>(GetTransientPackage(),Type);
        auto Report=MakeShared<FJsonObject>();
        GameEye::Systems::InspectAbilitySystem(Component,Report);
        TestTrue(TEXT("Optional Gameplay Abilities grant inventory"),Report->HasField(TEXT("abilities")));
        AddInfo(TEXT("Checked reflected Gameplay Ability System inventory"));
    }
    return !HasAnyErrors();
}
#endif
