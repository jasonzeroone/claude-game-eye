#pragma once

#include "BehaviorTree/BehaviorTree.h"
#include "BehaviorTree/BehaviorTreeComponent.h"
#include "BehaviorTree/BlackboardComponent.h"
#include "BehaviorTree/BlackboardData.h"
#include "BehaviorTree/Blackboard/BlackboardKeyType.h"
#include "BehaviorTree/BTDecorator.h"
#include "BehaviorTree/BTService.h"
#include "Engine/NetDriver.h"
#include "Engine/LevelStreaming.h"
#include "Engine/World.h"
#include "WorldPartition/WorldPartitionSubsystem.h"

namespace GameEye
{
namespace Systems
{
using FRow = TSharedPtr<FJsonObject>;
using FList = TArray<TSharedPtr<FJsonValue>>;
inline FRow NewRow(FList& List)
{
    FRow Row = MakeShared<FJsonObject>();
    List.Add(MakeShared<FJsonValueObject>(Row));
    return Row;
}

inline void Sample(UWorld* World,const FRow& Frame)
{
    int32 Loaded=0, Pending=0, Visible=0;
    for (ULevelStreaming* Level : World->GetStreamingLevels())
    {
        if (!IsValid(Level)) continue;
        if (Level->IsLevelLoaded()) ++Loaded;
        if (Level->IsLevelVisible()) ++Visible;
        if ((Level->ShouldBeLoaded() && !Level->IsLevelLoaded()) ||
            (Level->ShouldBeVisible() && !Level->IsLevelVisible())) ++Pending;
    }
    Frame->SetNumberField(TEXT("streamingLevels"),Loaded);
    Frame->SetNumberField(TEXT("pendingLevels"),Pending);
    Frame->SetNumberField(TEXT("visibleLevels"),Visible);
    if (World->IsPartitionedWorld() && World->IsGameWorld())
        if (const auto* P=World->GetSubsystem<UWorldPartitionSubsystem>())
            Frame->SetBoolField(TEXT("partitionReady"),P->IsStreamingCompleted());
}

inline void Network(UWorld* World,const FRow& Report)
{
    const FRow Net=MakeShared<FJsonObject>();
    Net->SetBoolField(TEXT("standalone"),World->GetNetMode()==NM_Standalone);
    Net->SetNumberField(TEXT("mode"),int32(World->GetNetMode()));
    if (const auto* Driver=World->GetNetDriver())
    {
        Net->SetNumberField(TEXT("clients"),Driver->ClientConnections.Num());
        Net->SetNumberField(TEXT("inBps"),Driver->InBytesPerSecond);
        Net->SetNumberField(TEXT("outBps"),Driver->OutBytesPerSecond);
        Net->SetNumberField(TEXT("inLost"),Driver->InPacketsLost);
        Net->SetNumberField(TEXT("outLost"),Driver->OutPacketsLost);
    }
    Report->SetObjectField(TEXT("network"),Net);
}

inline void ActorNet(AActor* Actor,const FRow& Row)
{
    const FRow Net=MakeShared<FJsonObject>();
    Net->SetBoolField(TEXT("replicates"),Actor->GetIsReplicated());
    Net->SetBoolField(TEXT("movement"),Actor->IsReplicatingMovement());
    Net->SetNumberField(TEXT("role"),int32(Actor->GetLocalRole()));
    Net->SetNumberField(TEXT("remoteRole"),int32(Actor->GetRemoteRole()));
    Net->SetNumberField(TEXT("updateHz"),Actor->GetNetUpdateFrequency());
    Net->SetNumberField(TEXT("dormancy"),int32(Actor->NetDormancy));
    Row->SetObjectField(TEXT("net"),Net);
}

// Inspect names and key types only. Blackboard values may contain player data.
inline void Trees(const FRow& Report)
{
    FList TreesOut;
    int32 Remaining=20000;
    for (TObjectIterator<UBehaviorTree> It; It; ++It)
    {
        UBehaviorTree* Tree=*It;
        if (!IsValid(Tree) || Tree->IsTemplate() || !Tree->GetPathName().StartsWith(TEXT("/Game/"))) continue;
        if (TreesOut.Num()>=500 || Remaining<=0) { Report->SetBoolField(TEXT("aiTruncated"),true); break; }
        auto Out=NewRow(TreesOut);
        auto* BB=Tree->GetBlackboardAsset();
        Out->SetStringField(TEXT("asset"),Tree->GetPathName());
        Out->SetBoolField(TEXT("root"),IsValid(Tree->RootNode.Get()));
        Out->SetStringField(TEXT("blackboard"),GetPathNameSafe(BB));
        FList Keys,Nodes;
        if (IsValid(BB))
        {
            for (int32 I=0;I<BB->GetNumKeys();++I)
            {
                if (--Remaining<0) {Report->SetBoolField(TEXT("aiTruncated"),true); break;}
                const auto Key=FBlackboard::FKey(uint16(I));
                const auto Item=NewRow(Keys);
                Item->SetStringField(TEXT("name"),BB->GetKeyName(Key).ToString());
                Item->SetStringField(TEXT("type"),GetNameSafe(BB->GetKeyType(Key).Get()));
            }
        }
        TArray<const UBTNode*> Pending;
        TSet<const UBTNode*> Seen;
        if (Tree->RootNode) Pending.Add(Tree->RootNode.Get());
        for (UBTDecorator* D : Tree->RootDecorators) Pending.Add(D);
        while(!Pending.IsEmpty())
        {
            if (--Remaining<0) {Report->SetBoolField(TEXT("aiTruncated"),true); break;}
            const auto* Node=Pending.Pop();
            if (!IsValid(Node) || Seen.Contains(Node)) continue;
            Seen.Add(Node);
            auto N=NewRow(Nodes);
            N->SetStringField(TEXT("name"),Node->GetName());
            N->SetStringField(TEXT("kind"),Node->GetClass()->GetName());
            FList Uses;
            for (TFieldIterator<FStructProperty> P(Node->GetClass()); P; ++P)
            {
                if (P->Struct!=FBlackboardKeySelector::StaticStruct()) continue;
                const auto* Sel=P->ContainerPtrToValuePtr<FBlackboardKeySelector>(Node);
                if (!Sel->SelectedKeyName.IsNone()) Uses.Add(MakeShared<FJsonValueString>(Sel->SelectedKeyName.ToString()));
            }
            N->SetArrayField(TEXT("reads"),Uses);
            if (const auto* Group=Cast<UBTCompositeNode>(Node))
            {
                N->SetNumberField(TEXT("children"),Group->GetChildrenNum());
                for (int32 I=0;I<Group->GetChildrenNum();++I)
                {
                    Pending.Add(Group->GetChildNode(I));
                    for (UBTDecorator* D : Group->Children[I].Decorators) Pending.Add(D);
                }
                for (UBTService* Service : Group->Services) Pending.Add(Service);
            }
        }
        Out->SetArrayField(TEXT("keys"),Keys);
        Out->SetArrayField(TEXT("nodes"),Nodes);
    }
    Report->SetArrayField(TEXT("behaviorTrees"),TreesOut);
}

// Keep GameplayAbilities optional. Never activate an ability or read its input bindings.
inline void InspectAbilitySystem(UActorComponent* C,const FRow& Row)
{
    const auto* Specs=FindFProperty<FStructProperty>(C->GetClass(),TEXT("ActivatableAbilities"));
    if (!Specs || Specs->Struct->GetName()!=TEXT("GameplayAbilitySpecContainer")) return;
    Row->SetBoolField(TEXT("abilitySystem"),true);
    const auto* A=FindFProperty<FArrayProperty>(Specs->Struct,TEXT("Items"));
    const auto* S=A? CastField<FStructProperty>(A->Inner):nullptr;
    if (!S) return;
    const auto* Ability=FindFProperty<FObjectPropertyBase>(S->Struct,TEXT("Ability"));
    const auto* Level=FindFProperty<FIntProperty>(S->Struct,TEXT("Level"));
    const auto* Active=FindFProperty<FByteProperty>(S->Struct,TEXT("ActiveCount"));
    if (!Ability || !Level) return;
    FScriptArrayHelper_InContainer Values(A,Specs->ContainerPtrToValuePtr<void>(C));
    FList Items;
    for(int32 I=0; I<Values.Num(); ++I)
    {
        if(I>=1024) {Row->SetBoolField(TEXT("abilityTruncated"),true);break;}
        const auto Item=NewRow(Items);
        const auto* Data=Values.GetRawPtr(I);
        const auto* Object=Ability->GetObjectPropertyValue_InContainer(Data);
        Item->SetStringField(TEXT("ability"),IsValid(Object)?Object->GetClass()->GetPathName():FString());
        Item->SetNumberField(TEXT("level"),Level->GetPropertyValue_InContainer(Data));
        if (Active) Item->SetNumberField(TEXT("active"),Active->GetPropertyValue_InContainer(Data));
    }
    Row->SetArrayField(TEXT("abilities"),Items);
}

inline void Extra(UActorComponent* C,const FRow& Row)
{
    Row->SetBoolField(TEXT("replicates"),C->GetIsReplicated());
    if (const auto* Tree=Cast<UBehaviorTreeComponent>(C))
    {
        Row->SetStringField(TEXT("behaviorTree"),GetPathNameSafe(Tree->GetCurrentTree()));
        Row->SetStringField(TEXT("activeTask"),GetNameSafe(Tree->GetActiveNode()));
    }
    if (const auto* BB=Cast<UBlackboardComponent>(C))
        Row->SetStringField(TEXT("blackboard"),GetPathNameSafe(BB->GetBlackboardAsset()));
    InspectAbilitySystem(C,Row);
}
}
}
