#pragma once

#if WITH_EDITOR
#include "Editor.h"
#include "Framework/Docking/TabManager.h"
#include "Kismet2/KismetEditorUtilities.h"
#include "SourceCodeNavigation.h"
#include "ToolMenus.h"
#include "Widgets/Docking/SDockTab.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/Layout/SScrollBox.h"
#include "Widgets/Text/STextBlock.h"

namespace GameEye
{
// Navigation is limited to loaded Unreal objects. No path, command or URL from a report is executed.
class FPanel
{
    const FName Id=TEXT("GameEye");
    TSharedPtr<SScrollBox> List;
    TSharedPtr<STextBlock> Status;
    TFunction<void()> Capture;
    FDelegateHandle Startup;
    int32 Count=0;
    bool Started=false;
    void Menu()
    {
        FToolMenuOwnerScoped Owner(this);
        auto& Section=UToolMenus::Get()->ExtendMenu(TEXT("LevelEditor.MainMenu.Window"))->FindOrAddSection(TEXT("GameEyeTools"));
        Section.AddMenuEntry(Id,FText::FromString(TEXT("Game Eye")),FText::FromString(TEXT("Inspect loaded actors and Blueprint graphs")),
            FSlateIcon(),FUIAction(FExecuteAction::CreateLambda([Name=Id](){FGlobalTabmanager::Get()->TryInvokeTab(Name);})));
    }
    void Say(const FString& Text) { Status->SetText(FText::FromString(Text)); }
    void Link(const FString& Text,UObject* Object)
    {
        if(++Count>500) return;
        TWeakObjectPtr<UObject> Weak(Object);
        List->AddSlot().Padding(2)[SNew(SButton).Text(FText::FromString(Text))
            .ToolTipText(FText::FromString(Object->GetPathName()))
            .OnClicked_Lambda([this,Weak]()
            {
                if(!Weak.IsValid()) Say(TEXT("Target unloaded. Refresh to rescan."));
                else if(auto* A=Cast<AActor>(Weak.Get()))
                {
                    if(GEditor&&A->GetWorld()==GEditor->GetEditorWorldContext().World())
                    {
                        GEditor->SelectNone(false,true);
                        GEditor->SelectActor(A,true,true,true);
                        GEditor->MoveViewportCamerasToActor(*A,false);
                    }
                    else Say(TEXT("Open the matching editor world first."));
                }
                else if(auto* Fn=Cast<UFunction>(Weak.Get()))
                {
                    if(!FSourceCodeNavigation::NavigateToFunction(Fn))
                        Say(TEXT("No source accessor available. Check IDE and debug symbols."));
                }
                else FKismetEditorUtilities::BringKismetToFocusAttentionOnObject(Weak.Get());
                return FReply::Handled();
            })];
    }
    FReply Refresh()
    {
        List->ClearChildren();
        Count=0;
        UWorld* World=GEditor?GEditor->GetEditorWorldContext().World():nullptr;
        if(!World){ Say(TEXT("Open an editor world to inspect.")); return FReply::Handled(); }
        TArray<TPair<FString,UObject*>> Browse;
        for(TActorIterator<AActor> It(World); It; ++It)
        {
            AActor* A=*It;
            bool Missing=false,Replication=false;
            for(UActorComponent* Component:A->GetComponents())
            {
                if(!IsValid(Component)) continue;
                if(const auto* Mesh=Cast<UStaticMeshComponent>(Component))
                    Missing|=!Mesh->GetStaticMesh();
                Replication|=Component->GetIsReplicated()&&!A->GetIsReplicated();
            }
            if(Missing) Link(TEXT("Missing static mesh  /  ")+A->GetActorNameOrLabel(),A);
            if(Replication) Link(TEXT("Replication mismatch  /  ")+A->GetActorNameOrLabel(),A);
            if(Browse.Num()<150) Browse.Emplace(TEXT("Actor  /  ")+A->GetActorNameOrLabel(),A);
        }
        for(TObjectIterator<UBlueprint> It; It; ++It)
        {
            auto* BP=*It;
            if(!IsValid(BP)||BP->IsTemplate()||!BP->GetPathName().StartsWith(TEXT("/Game/"))) continue;
            if(BP->Status==BS_Error) Link(TEXT("Compile error  /  ")+BP->GetName(),BP);
            TArray<UEdGraph*> All;
            BP->GetAllGraphs(All);
            for(auto* Graph:All)
            {
                if(!IsValid(Graph)) continue;
                for(UEdGraphNode* Node:Graph->Nodes)
                {
                    if(!IsValid(Node)) continue;
                    bool Orphan=false,Input=false,Connected=false;
                    for(UEdGraphPin* Pin:Node->GetAllPins())
                    {
                        if(!Pin) continue;
                        Orphan|=Pin->bOrphanedPin;
                        if(Pin->Direction==EGPD_Input&&Pin->PinType.PinCategory==UEdGraphSchema_K2::PC_Exec)
                        {
                            Input=true;
                            Connected|=!Pin->LinkedTo.IsEmpty();
                        }
                    }
                    const bool Issue=Orphan||Node->bHasCompilerMessage||(Input&&!Connected);
                    if(!Issue&&Browse.Num()>=500) continue;
                    UFunction* Fn=Graphs::Native(Node);
                    if(!Issue&&!Fn) continue;
                    FString Tag=BP->GetName()+TEXT(" / ")+Graph->GetName()+TEXT(" / ")+Node->GetNodeTitle(ENodeTitleType::ListView).ToString();
                    if(Issue) Link((Orphan?TEXT("Orphaned pin  /  "):Node->bHasCompilerMessage?TEXT("Compiler message  /  "):TEXT("Disconnected  /  "))+Tag,Node);
                    if(Fn)
                    {
                        if(Issue) Link(TEXT("C++  /  ")+Fn->GetPathName(),Fn);
                        else
                        {
                            Browse.Emplace(TEXT("Blueprint  /  ")+Tag,Node);
                            Browse.Emplace(TEXT("C++  /  ")+Fn->GetPathName(),Fn);
                        }
                    }
                }
            }
        }
        const int32 Issues=Count;
        for(auto& Pair:Browse) Link(Pair.Key,Pair.Value);
        Say(FString::Printf(TEXT("%s   /   %d issue links   /   up to 500 links, loaded assets only"),*World->GetMapName(),Issues));
        return FReply::Handled();
    }
    TSharedRef<SDockTab> Spawn(const FSpawnTabArgs&)
    {
        auto Tab=SNew(SDockTab).TabRole(ETabRole::NomadTab)
        [
            SNew(SVerticalBox)
            +SVerticalBox::Slot().AutoHeight().Padding(5)[SAssignNew(Status,STextBlock).AutoWrapText(true)]
            +SVerticalBox::Slot().AutoHeight().Padding(5)
            [
                SNew(SHorizontalBox)
                +SHorizontalBox::Slot().AutoWidth()[SNew(SButton).Text(FText::FromString(TEXT("Refresh issues"))).OnClicked_Raw(this,&FPanel::Refresh)]
                +SHorizontalBox::Slot().AutoWidth().Padding(6,0)
                [SNew(SButton).Text(FText::FromString(TEXT("Capture local sample"))).OnClicked_Lambda([this]()
                {
                    Capture();
                    Say(TEXT("Capture requested. Check Saved/GameEye when sampling finishes."));
                    return FReply::Handled();
                })]
            ]
            +SVerticalBox::Slot().FillHeight(1)[SAssignNew(List,SScrollBox)]
        ];
        Refresh();
        return Tab;
    }
public:
    void Start(TFunction<void()> OnCapture)
    {
        if(!GIsEditor||IsRunningCommandlet()||IsRunningGame()) return;
        Started=true;
        Capture=MoveTemp(OnCapture);
        FGlobalTabmanager::Get()->RegisterNomadTabSpawner(Id,FOnSpawnTab::CreateRaw(this,&FPanel::Spawn))
            .SetDisplayName(FText::FromString(TEXT("Game Eye"))).SetMenuType(ETabSpawnerMenuType::Hidden);
        Startup=UToolMenus::RegisterStartupCallback(FSimpleMulticastDelegate::FDelegate::CreateRaw(this,&FPanel::Menu));
    }
    void Stop()
    {
        if(!Started) return;
        UToolMenus::UnRegisterStartupCallback(Startup);
        UToolMenus::UnregisterOwner(this);
        if(auto Tab=FGlobalTabmanager::Get()->FindExistingLiveTab(Id)) Tab->RequestCloseTab();
        FGlobalTabmanager::Get()->UnregisterNomadTabSpawner(Id);
        List.Reset();
        Status.Reset();
    }
};
}
#endif
