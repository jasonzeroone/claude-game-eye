#pragma once

#if WITH_EDITOR
#include "AssetRegistry/AssetRegistryModule.h"
#include "EdGraphSchema_K2.h"
#include "K2Node_CallFunction.h"
#include "K2Node_Event.h"
#include "K2Node_FunctionEntry.h"

namespace GameEye::Graphs
{
using namespace GameEye::Systems;

inline UFunction* Native(UEdGraphNode* Node)
{
    const auto* Call=Cast<UK2Node_CallFunction>(Node);
    UFunction* Fn=Call?Call->GetTargetFunction():nullptr;
    return IsValid(Fn) && Fn->HasAnyFunctionFlags(FUNC_Native)?Fn:nullptr;
}

struct FBudget
{
    int32 Nodes=25000, Links=100000, Graphs=4096, Packages=50000;
    bool Partial=false;
};

inline void Export(UBlueprint* BP,const TArray<UEdGraph*>& All,const FRow& Asset,FBudget& Budget)
{
    FList Routes,Packages;
    auto& Registry=FAssetRegistryModule::GetRegistry();
    TArray<FName> Dependencies;
    const bool Found=Registry.GetDependencies(BP->GetOutermost()->GetFName(),Dependencies);
    Asset->SetBoolField(TEXT("dependenciesAvailable"),Found&&!Registry.IsLoadingAssets());
    for(FName Name:Dependencies)
    {
        if(Budget.Packages<=0){ Budget.Partial=true; break; }
        --Budget.Packages;
        Packages.Add(MakeShared<FJsonValueString>(Name.ToString()));
    }
    Asset->SetArrayField(TEXT("dependencies"),Packages);
    TSet<UEdGraph*> Seen;
    for(UEdGraph* Graph:All)
    {
        if(!IsValid(Graph)||Seen.Contains(Graph)) continue;
        Seen.Add(Graph);
        if(Budget.Graphs<=0||Budget.Nodes<=0){ Budget.Partial=true; break; }
        --Budget.Graphs;
        const auto Route=NewRow(Routes);
        Route->SetStringField(TEXT("name"),Graph->GetPathName(BP));
        FList Nodes;
        bool Partial=false;
        for(UEdGraphNode* N:Graph->Nodes)
        {
            if(Budget.Nodes<=0){ Partial=true; break; }
            if(!IsValid(N)||!N->NodeGuid.IsValid()){ Partial=true; continue; }
            --Budget.Nodes;
            const auto Row=NewRow(Nodes);
            const FString Kind=N->GetClass()->GetName();
            Row->SetStringField(TEXT("id"),N->NodeGuid.ToString());
            Row->SetStringField(TEXT("kind"),Kind);
            Row->SetStringField(TEXT("title"),N->GetNodeTitle(ENodeTitleType::ListView).ToString().Left(256));
            if(const auto* Fn=Native(N)) Row->SetStringField(TEXT("native"),Fn->GetPathName());
            FList Next;
            bool In=false,Out=false;
            for(UEdGraphPin* Pin:N->GetAllPins())
            {
                if(!Pin||Pin->bOrphanedPin||Pin->PinType.PinCategory!=UEdGraphSchema_K2::PC_Exec) continue;
                if(Pin->Direction==EGPD_Input){ In=true; continue; }
                Out=true;
                for(UEdGraphPin* To:Pin->LinkedTo)
                {
                    if(Budget.Links<=0){ Partial=true; break; }
                    if(!To||To->bOrphanedPin||!IsValid(To->GetOwningNode())){ Partial=true; continue; }
                    --Budget.Links;
                    Next.Add(MakeShared<FJsonValueString>(To->GetOwningNode()->NodeGuid.ToString()));
                }
            }
            const bool Entry=N->IsA<UK2Node_Event>()||N->IsA<UK2Node_FunctionEntry>()||
                (Out&&!In&&(Kind.StartsWith(TEXT("K2Node_Input"))||Kind==TEXT("K2Node_EnhancedInputAction")||Kind==TEXT("K2Node_Tunnel")));
            if(Out&&!In&&!Entry) Partial=true; // Unknown event provider. Do not infer dead code.
            Row->SetBoolField(TEXT("entry"),Entry);
            Row->SetBoolField(TEXT("exec"),In||Out);
            Row->SetArrayField(TEXT("next"),Next);
        }
        Route->SetBoolField(TEXT("truncated"),Partial);
        Route->SetArrayField(TEXT("nodes"),Nodes);
    }
    Asset->SetArrayField(TEXT("flowGraphs"),Routes);
}
}
#endif
