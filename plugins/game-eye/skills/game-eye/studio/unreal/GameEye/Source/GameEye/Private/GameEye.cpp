#include "CoreMinimal.h"
#include "Modules/ModuleManager.h"
#include "GameEyeInspectCommandlet.h"

#if !UE_BUILD_SHIPPING && !UE_BUILD_TEST
#include "Containers/Ticker.h"
#include "Dom/JsonObject.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "GameFramework/Actor.h"
#include "Components/ActorComponent.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "HAL/IConsoleManager.h"
#include "HAL/PlatformMemory.h"
#include "RenderTimer.h"
#include "DynamicRHI.h"
#include "Blueprint/BlueprintExceptionInfo.h"
#include "Components/LightComponentBase.h"
#include "Components/StaticMeshComponent.h"
#include "GameEyeLive.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Components/Widget.h"
#include "Engine/StaticMesh.h"
#include "Engine/SkeletalMesh.h"
#include "Engine/LevelStreaming.h"
#include "Engine/Level.h"
#include "Materials/MaterialInterface.h"
#include "NavigationSystem.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/Character.h"
#include "GameFramework/PlayerController.h"
#include "NavigationData.h"
#include "WorldPartition/WorldPartitionSubsystem.h"
#include "Animation/AnimInstance.h"
#include "UObject/Script.h"
#include "UObject/Stack.h"
#include "UObject/UObjectIterator.h"
#include "UObject/UnrealType.h"
#include "Layout/Geometry.h"
#include "GameEyeSystems.h"
#if WITH_EDITOR
#include "Engine/Blueprint.h"
#include "MaterialEditingLibrary.h"
#include "Engine/BlueprintGeneratedClass.h"
#include "FileHelpers.h"
#include "EdGraph/EdGraph.h"
#include "EdGraph/EdGraphNode.h"
#include "EdGraph/EdGraphPin.h"
#include "GameEyeGraphs.h"
#include "GameEyePanel.h"
#endif

namespace GameEye
{
using Object = TSharedPtr<FJsonObject>;
using Array = TArray<TSharedPtr<FJsonValue>>;
static Object Make() { return MakeShared<FJsonObject>(); }
static void Add(Array& Items, const Object& Value) { Items.Add(MakeShared<FJsonValueObject>(Value)); }
static Array XYZ(FVector V)
{
    return {MakeShared<FJsonValueNumber>(V.X), MakeShared<FJsonValueNumber>(V.Y), MakeShared<FJsonValueNumber>(V.Z)};
}

static UObject* Reference(const UStruct* Type, void* Data, const TCHAR* Name)
{
    const auto* P = FindFProperty<FObjectPropertyBase>(Type,Name);
    return P ? P->GetObjectPropertyValue_InContainer(Data) : nullptr;
}

// Inspect reflected plugin types only when installed. No dependency on optional engine plugins.
static void Niagara(UActorComponent* C, const Object& Row)
{
    UObject* System = Reference(C->GetClass(),C,TEXT("Asset"));
    Row->SetStringField(TEXT("effect"),GetPathNameSafe(System));
    if (!IsValid(System)) return;
    const auto* Handles = FindFProperty<FArrayProperty>(System->GetClass(),TEXT("EmitterHandles"));
    const auto* Inner = Handles ? CastField<FStructProperty>(Handles->Inner) : nullptr;
    if (!Inner) return;
    FScriptArrayHelper_InContainer Items(Handles,System);
    Row->SetNumberField(TEXT("emitters"),Items.Num());
    if (const auto* Flag = FindFProperty<FBoolProperty>(Inner->Struct,TEXT("bIsEnabled")))
    {
        int32 Enabled = 0;
        for (int32 I=0; I<Items.Num(); ++I)
            if (Flag->GetPropertyValue_InContainer(Items.GetRawPtr(I))) ++Enabled;
        Row->SetNumberField(TEXT("enabledEmitters"),Enabled);
    }
}

static void Rig(UActorComponent* C, const Object& Row)
{
    UObject* Asset = Reference(C->GetClass(),C,TEXT("ControlRigClass"));
    if (auto* Ref = FindFProperty<FStructProperty>(C->GetClass(),TEXT("ControlRigAssetReference")))
    {
        void* Data = Ref->ContainerPtrToValuePtr<void>(C);
        Asset = Reference(Ref->Struct,Data,TEXT("BlueprintRigClass"));
        if (!Asset) Asset = Reference(Ref->Struct,Data,TEXT("ControlRigAsset"));
    }
    Row->SetStringField(TEXT("rig"),GetPathNameSafe(Asset));
    const auto* Bindings = FindFProperty<FArrayProperty>(C->GetClass(),TEXT("MappedElements"));
    const auto* Inner = Bindings ? CastField<FStructProperty>(Bindings->Inner) : nullptr;
    if (!Inner) return;
    FScriptArrayHelper_InContainer Items(Bindings,C);
    Row->SetNumberField(TEXT("mappings"),Items.Num());
    if (const auto* Link = FindFProperty<FObjectPropertyBase>(Inner->Struct,TEXT("SceneComponent")))
    {
        int32 Missing = 0;
        for (int32 I=0; I<Items.Num(); ++I)
            if (!IsValid(Link->GetObjectPropertyValue_InContainer(Items.GetRawPtr(I)))) ++Missing;
        Row->SetNumberField(TEXT("unboundMappings"),Missing);
    }
}

static Object Component(UActorComponent* C)
{
    Object Row = Make();
    Row->SetStringField(TEXT("name"), C->GetName());
    Row->SetStringField(TEXT("class"), C->GetClass()->GetName());
    Row->SetBoolField(TEXT("active"), C->IsActive());
    Systems::Extra(C,Row);
    if (const UPrimitiveComponent* Prim = Cast<UPrimitiveComponent>(C))
    {
        Row->SetStringField(TEXT("profile"),Prim->GetCollisionProfileName().ToString());
        Row->SetNumberField(TEXT("collision"),int32(Prim->GetCollisionEnabled()));
        Row->SetBoolField(TEXT("simulating"),Prim->IsSimulatingPhysics());
        TArray<UPrimitiveComponent*> Overlaps;
        Prim->GetOverlappingComponents(Overlaps);
        Row->SetNumberField(TEXT("overlaps"),Overlaps.Num());
        Row->SetBoolField(TEXT("visible"),Prim->IsVisible());
        Row->SetArrayField(TEXT("center"),XYZ(Prim->Bounds.Origin));
        Row->SetArrayField(TEXT("size"),XYZ(2*Prim->Bounds.BoxExtent));
    }
    if (auto* Static = Cast<UStaticMeshComponent>(C))
    {
        UStaticMesh* Mesh = Static->GetStaticMesh();
        Row->SetStringField(TEXT("mesh"),Mesh ? Mesh->GetPathName() : FString());
        if (Mesh && !Mesh->IsCompiling())
        {
            Row->SetNumberField(TEXT("lods"),Mesh->GetNumLODs());
            if (Mesh->GetNumLODs()) Row->SetNumberField(TEXT("triangles"),Mesh->GetNumTriangles(0));
            Row->SetBoolField(TEXT("nanite"),Mesh->HasValidNaniteData());
        }
        if (auto* Instances = Cast<UInstancedStaticMeshComponent>(C))
            Row->SetNumberField(TEXT("instances"),Instances->GetInstanceCount());
    }
    if (auto* Mesh = Cast<UMeshComponent>(C))
    {
        Array Materials;
        for (int32 Slot = 0; Slot < Mesh->GetNumMaterials(); ++Slot)
        {
            UMaterialInterface* Mat = Mesh->GetMaterial(Slot);
            if (!Mat) { Materials.Add(MakeShared<FJsonValueNull>()); continue; }
            Object Material = Make();
            Material->SetStringField(TEXT("asset"),Mat->GetPathName());
            Material->SetBoolField(TEXT("twoSided"),Mat->IsTwoSided());
            Material->SetNumberField(TEXT("blend"),int32(Mat->GetBlendMode()));
#if WITH_EDITOR
            if (!GUsingNullRHI && FParse::Param(FCommandLine::Get(),TEXT("GameEyeShaders")))
            {
                const auto Stats = UMaterialEditingLibrary::GetStatistics(Mat);
                if (Stats.NumPixelShaderInstructions > 0)
                    Material->SetNumberField(TEXT("pixelInstructions"),Stats.NumPixelShaderInstructions);
                if (Stats.NumVertexShaderInstructions > 0)
                    Material->SetNumberField(TEXT("vertexInstructions"),Stats.NumVertexShaderInstructions);
            }
#endif
            Add(Materials,Material);
        }
        Row->SetArrayField(TEXT("materials"),Materials);
    }
    if (auto* Skin = Cast<USkeletalMeshComponent>(C))
    {
        Row->SetStringField(TEXT("skeleton"),GetPathNameSafe(Skin->GetSkeletalMeshAsset()));
        Row->SetStringField(TEXT("animation"),GetPathNameSafe(Skin->GetAnimClass()));
        Row->SetNumberField(TEXT("animationMode"),int32(Skin->GetAnimationMode()));
        Row->SetNumberField(TEXT("animationRate"),Skin->GlobalAnimRateScale);
        Row->SetNumberField(TEXT("bones"),Skin->GetNumBones());
        if (UAnimInstance* Anim = Skin->GetAnimInstance())
        {
            Array Nodes;
            for (TFieldIterator<FStructProperty> It(Anim->GetClass()); It; ++It)
            {
                const FString Type = It->Struct->GetName();
                if (Type.Contains(TEXT("IK")) || Type.Contains(TEXT("ControlRig")))
                    Nodes.Add(MakeShared<FJsonValueString>(Type));
            }
            Row->SetArrayField(TEXT("rigNodes"),Nodes);
        }
    }
    if (auto* Light = Cast<ULightComponentBase>(C))
    {
        Row->SetNumberField(TEXT("intensity"),Light->Intensity);
        Row->SetBoolField(TEXT("shadows"),Light->CastShadows);
    }
    // Optional engine plugins stay optional. Inspect only known asset references.
    if (C->GetClass()->GetName().Contains(TEXT("Niagara")))
        Niagara(C,Row);
    if (C->GetClass()->GetName().Contains(TEXT("ControlRig")))
        Rig(C,Row);
    if (C->GetClass()->GetName().Contains(TEXT("Landscape")))
        if (const auto* Size = FindFProperty<FIntProperty>(C->GetClass(),TEXT("ComponentSizeQuads")))
            Row->SetNumberField(TEXT("quads"),Size->GetPropertyValue_InContainer(C));
    return Row;
}

static void UI(UWorld* World, Object& Report)
{
    Array Widgets;
    for (TObjectIterator<UWidget> It; It; ++It)
    {
        UWidget* Widget = *It;
        if (!IsValid(Widget) || Widget->IsTemplate() || Widget->GetWorld()!=World) continue;
        if (Widgets.Num()>=8192) { Report->SetBoolField(TEXT("widgetsTruncated"),true); break; }
        Object Row = Make();
        Row->SetStringField(TEXT("id"),Widget->GetPathName());
        Row->SetStringField(TEXT("class"),Widget->GetClass()->GetName());
        Row->SetBoolField(TEXT("enabled"),Widget->GetIsEnabled());
        Row->SetBoolField(TEXT("visible"),Widget->IsVisible());
        const auto& Geometry = Widget->GetCachedGeometry();
        const auto Start = Geometry.GetAbsolutePosition();
        const auto Size = Geometry.GetAbsoluteSize();
        Row->SetNumberField(TEXT("x"),Start.X);
        Row->SetNumberField(TEXT("y"),Start.Y);
        Row->SetNumberField(TEXT("width"),Size.X);
        Row->SetNumberField(TEXT("height"),Size.Y);
        Add(Widgets,Row);
    }
    Report->SetArrayField(TEXT("widgets"),Widgets);
}

#if WITH_EDITOR
static void Blueprints(Object& Report)
{
    Array Assets;
    Graphs::FBudget Budget;
    for (TObjectIterator<UBlueprint> It; It; ++It)
    {
        UBlueprint* BP = *It;
        if (!IsValid(BP) || BP->IsTemplate() || !BP->GetPathName().StartsWith(TEXT("/Game/"))) continue;
        Object Asset = Make();
        Asset->SetStringField(TEXT("asset"),BP->GetPathName());
        Asset->SetBoolField(TEXT("error"),BP->Status==BS_Error);
        Asset->SetBoolField(TEXT("warnings"),BP->Status==BS_UpToDateWithWarnings);
        TArray<UEdGraph*> Graphs;
        BP->GetAllGraphs(Graphs);
        GameEye::Graphs::Export(BP,Graphs,Asset,Budget);
        int32 Nodes = 0;
        Array Diagnostics;
        for (UEdGraph* Graph : Graphs)
        {
            if (!IsValid(Graph)) continue;
            for (UEdGraphNode* Node : Graph->Nodes)
            {
                if (!IsValid(Node)) continue;
                ++Nodes;
                int32 Orphans = 0;
                for (UEdGraphPin* Pin : Node->GetAllPins())
                    if (Pin && Pin->bOrphanedPin) ++Orphans;
                if (!Orphans && !Node->bHasCompilerMessage) continue;
                Object Issue = Make();
                Issue->SetStringField(TEXT("graph"),Graph->GetName());
                Issue->SetStringField(TEXT("guid"),Node->NodeGuid.ToString());
                Issue->SetNumberField(TEXT("orphans"),Orphans);
                if (Node->bHasCompilerMessage) Issue->SetNumberField(TEXT("messageType"),Node->ErrorType);
                Add(Diagnostics,Issue);
            }
        }
        Asset->SetNumberField(TEXT("graphs"),Graphs.Num());
        Asset->SetNumberField(TEXT("nodes"),Nodes);
        Asset->SetArrayField(TEXT("diagnostics"),Diagnostics);
        Add(Assets,Asset);
    }
    Report->SetArrayField(TEXT("blueprints"),Assets);
    if (Budget.Partial) Report->SetBoolField(TEXT("flowTruncated"),true);
}
#endif

static Object Scene(UWorld* World)
{
    Object Report = Make();
    Report->SetStringField(TEXT("engine"), TEXT("Unreal"));
    Report->SetNumberField(TEXT("deepVersion"),1);
    Systems::Network(World,Report);
    Systems::Trees(Report);
    Report->SetStringField(TEXT("version"), FEngineVersion::Current().ToString());
    Report->SetStringField(TEXT("mode"), World->WorldType == EWorldType::Editor ? TEXT("Editor") :
        World->WorldType == EWorldType::PIE ? TEXT("PIE") : TEXT("Game"));
    Report->SetStringField(TEXT("map"), World->GetMapName());
    Report->SetStringField(TEXT("units"), TEXT("cm"));
    Report->SetBoolField(TEXT("partitioned"), World->IsPartitionedWorld());
    if (World->IsPartitionedWorld() && World->IsGameWorld())
        if (auto* Partition = World->GetSubsystem<UWorldPartitionSubsystem>())
            Report->SetBoolField(TEXT("partitionStreamingComplete"),Partition->IsStreamingCompleted());
    Report->SetBoolField(TEXT("nullRhi"),GUsingNullRHI);
    Object Rendering = Make();
    for (const TCHAR* Key : {TEXT("r.DynamicGlobalIlluminationMethod"),TEXT("r.ReflectionMethod"),
        TEXT("r.Lumen.DiffuseIndirect.Allow"),TEXT("r.Lumen.Reflections.Allow"),TEXT("r.Nanite"),
        TEXT("r.Shadow.Virtual.Enable"),TEXT("r.Shadow.Virtual.MaxPhysicalPages"),TEXT("r.Nanite.MaxVisibleClusters")})
        if (const auto* CVar = IConsoleManager::Get().FindConsoleVariable(Key))
            Rendering->SetNumberField(Key,CVar->GetInt());
    Report->SetObjectField(TEXT("rendering"),Rendering);
    Array Streaming;
    for (ULevelStreaming* Level : World->GetStreamingLevels())
    {
        if (!IsValid(Level)) continue;
        Object Row = Make();
        Row->SetStringField(TEXT("asset"),Level->GetWorldAssetPackageName());
        Row->SetBoolField(TEXT("loaded"),Level->IsLevelLoaded());
        Row->SetBoolField(TEXT("visible"),Level->IsLevelVisible());
        Row->SetBoolField(TEXT("requested"),Level->ShouldBeLoaded());
        Add(Streaming,Row);
    }
    Report->SetArrayField(TEXT("streaming"),Streaming);
    UI(World,Report);
#if WITH_EDITOR
    Blueprints(Report);
#endif
    auto* Nav = UNavigationSystemV1::GetCurrent(World);
    auto* Data = Nav ? Nav->GetDefaultNavDataInstance(FNavigationSystem::DontCreate) : nullptr;
    Report->SetBoolField(TEXT("navigation"),Data != nullptr);
    auto* Controller = World->GetFirstPlayerController();
    APawn* Player = Controller ? Controller->GetPawn() : nullptr;
    const FVector Search(100,100,250);
    FNavLocation Goal;
    const bool HasGoal = Data && Player && Nav->ProjectPointToNavigation(Player->GetActorLocation(),Goal,Search,Data);
    int32 Paths = 0;
    Array Actors;
    for (TActorIterator<AActor> It(World); It; ++It)
    {
        AActor* Actor = *It;
        if (Actors.Num() >= 25000) { Report->SetBoolField(TEXT("truncated"),true); break; }
        Object Row = Make();
        Row->SetStringField(TEXT("id"),Actor->GetPathName());
        Row->SetStringField(TEXT("name"),Actor->GetActorNameOrLabel());
        Row->SetStringField(TEXT("class"),Actor->GetClass()->GetName());
        Row->SetStringField(TEXT("classPath"),Actor->GetClass()->GetPathName());
        Systems::ActorNet(Actor,Row);
        Row->SetStringField(TEXT("parent"),GetPathNameSafe(Actor->GetAttachParentActor()));
        Row->SetStringField(TEXT("level"),GetPathNameSafe(Actor->GetLevel()));
        Row->SetArrayField(TEXT("position"), XYZ(Actor->GetActorLocation()));
        if (Data && Actor->IsA<APawn>())
        {
            FNavLocation Projected;
            const bool OnMesh = Nav->ProjectPointToNavigation(Actor->GetActorLocation(),Projected,Search,Data);
            Row->SetBoolField(TEXT("onNavMesh"),OnMesh);
            if (OnMesh && HasGoal && Actor!=Player && Paths++ < 64)
            {
                FPathFindingQuery Query(Actor,*Data,Projected.Location,Goal.Location);
                Query.SetAllowPartialPaths(false);
                Row->SetBoolField(TEXT("pathToPlayer"),Nav->TestPathSync(Query));
            }
        }
        FVector Center, Extent;
        Actor->GetActorBounds(false,Center,Extent);
        Row->SetArrayField(TEXT("center"),XYZ(Center));
        Row->SetArrayField(TEXT("size"),XYZ(Extent*2));
        Row->SetBoolField(TEXT("hidden"),Actor->IsHidden());
        Row->SetBoolField(TEXT("collision"),Actor->GetActorEnableCollision());
        Array Components;
        for (UActorComponent* C : Actor->GetComponents())
            if (IsValid(C)) Add(Components,Component(C));
        Row->SetArrayField(TEXT("components"),Components);
        Add(Actors,Row);
    }
    Report->SetArrayField(TEXT("actors"),Actors);
    return Report;
}

static bool Save(const Object& Report, bool Batch)
{
    FString Body;
    auto Writer = TJsonWriterFactory<TCHAR,TCondensedJsonPrintPolicy<TCHAR>>::Create(&Body);
    const FString Dir = FPaths::ProjectSavedDir() / TEXT("GameEye");
    IFileManager::Get().MakeDirectory(*Dir,true);
    const FString Name = Batch ? TEXT("capture.json") : FGuid::NewGuid().ToString()+TEXT(".json");
    const FString File = Dir / Name;
    if (FJsonSerializer::Serialize(Report.ToSharedRef(),Writer) &&
        FFileHelper::SaveStringToFile(Body,*File,FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM))
    {
        UE_LOG(LogTemp,Display,TEXT("Game Eye wrote %s"),*File);
        return true;
    }
    else { UE_LOG(LogTemp,Error,TEXT("Game Eye could not write %s"),*File); }
    return false;
}

class FInspector : public IModuleInterface
{
    FTSTicker::FDelegateHandle Ticker;
    FLive Live;
#if WITH_EDITOR
    FPanel Panel;
#endif
    IConsoleObject* Command = nullptr;
    TWeakObjectPtr<UWorld> Observed;
    Array Frames, Events, Actions;
    FString Map;
    bool Trimmed = false;
    void Record(const UObject* Context, const FFrame& Stack, const TCHAR* Error, int32 Signal, int32 Offset)
    {
        if (!IsInGameThread() || !Count || !Context || !Observed.IsValid() || Context->GetWorld()!=Observed.Get()) return;
        if (Events.Num()>=4096) { Trimmed = true; return; }
        Object Event = Make();
        Event->SetNumberField(TEXT("frame"),double(GFrameCounter));
        Event->SetStringField(TEXT("class"),Context->GetClass()->GetPathName());
        Event->SetStringField(TEXT("function"),GetNameSafe(Stack.Node));
        if (Error) Event->SetStringField(TEXT("exception"),Error);
        else
        {
            Event->SetNumberField(TEXT("signal"),Signal);
            Event->SetNumberField(TEXT("offset"),Offset);
        }
#if WITH_EDITOR
        if (Stack.Node && Stack.Code && Stack.Node->Script.Num()>0)
        {
            const auto Code = UPTRINT(Stack.Code);
            const auto First = UPTRINT(Stack.Node->Script.GetData());
            const auto* Owner = Cast<UBlueprintGeneratedClass>(Stack.Node->GetOuter());
            if (Owner && Code>First && Code<=First+Stack.Node->Script.Num())
            {
                auto* Node = Owner->GetDebugData().FindSourceNodeFromCodeLocation(Stack.Node,int32(Code-First-1),true);
                if (Node)
                {
                    Event->SetStringField(TEXT("guid"),Node->NodeGuid.ToString());
                    Event->SetStringField(TEXT("blueprint"),GetPathNameSafe(Owner->ClassGeneratedBy));
                    if (auto* Graph=Node->GetGraph()) Event->SetStringField(TEXT("graph"),Graph->GetPathName(Owner->ClassGeneratedBy));
                }
            }
        }
#endif
        Add(Events,Event);
    }
    void Exception(const UObject* Context, const FFrame& Stack, const FBlueprintExceptionInfo& Info)
    {
        if (const TCHAR* Error = LexBlueprintExceptionType(Info.GetType()))
        {
            Live.Signal(Context,Error);
            Record(Context,Stack,Error,0,0);
        }
    }
    void Profile(const FScriptInstrumentationSignal& Signal)
    {
        if (!IsInGameThread() || !Count || !Signal.IsStackFrameValid()) return;
        const FFrame& Stack = Signal.GetStackFrame();
        if (Stack.Node && Stack.Code)
            Record(Signal.GetContextObject(),Stack,nullptr,int32(Signal.GetType()),Signal.GetScriptCodeOffset());
    }
    int32 Count = 0;
    bool Batch = false;
    double Last = 0;

    void Start()
    {
        Observed.Reset();
        Events.Reset();
        Trimmed = false;
        FParse::Value(FCommandLine::Get(),TEXT("GameEyeMap="),Map);
        Frames.Reset();
        Count = 120;
        FParse::Value(FCommandLine::Get(),TEXT("GameEyeFrames="),Count);
        Count = FMath::Clamp(Count,1,3600);
        Actions.Reset();
        if (Batch && FParse::Param(FCommandLine::Get(),TEXT("GameEyePlay")))
        {
            const FString Route = FPaths::ProjectSavedDir() / TEXT("GameEye/scenario.json");
            FString Data;
            if (!FFileHelper::LoadFileToString(Data,*Route) ||
                !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Data),Actions) ||
                Actions.Num()!=Count)
            {
                Count = 0;
                UE_LOG(LogTemp,Error,TEXT("Invalid Game Eye scenario"));
                FPlatformMisc::RequestExit(false);
            }
        }
    }

    bool Finish(UWorld* W)
    {
        Count = 0;
        Object Report = Scene(W);
        Report->SetArrayField(TEXT("frames"),Frames);
        Report->SetArrayField(TEXT("events"),Events);
        Report->SetBoolField(TEXT("eventsTruncated"),Trimmed);
        Save(Report,Batch);
        if (Batch) FPlatformMisc::RequestExit(false);
        return true;
    }

    bool Tick(float)
    {
        Live.Tick();
        if (!Count || !GEngine) return true;
        UWorld* W = nullptr;
        for (const auto& Context : GEngine->GetWorldContexts())
        {
            if (!Context.World()) continue;
            if (Context.WorldType == EWorldType::Game || Context.WorldType == EWorldType::PIE)
            {
                if (Context.World()->HasBegunPlay()) W = Context.World();
                break;
            }
            if (Context.WorldType == EWorldType::Editor) W = Context.World();
        }
        if (!W || (!Map.IsEmpty() && W->GetMapName()!=Map)) return true;
        if (W->WorldType != EWorldType::Editor && !W->AreActorsInitialized()) return true;
        const double Now = FPlatformTime::Seconds();
        if (Observed.Get() != W) { Observed = W; Frames.Reset(); Last = Now; return true; }
        // Wait until the game has advanced after the last input, even on one-tick routes.
        if (Frames.Num()==Count)
        {
            if (APlayerController* Player = W->GetFirstPlayerController())
                if (APawn* Pawn = Player->GetPawn())
                    Frames.Last()->AsObject()->SetArrayField(TEXT("afterPlayer"),XYZ(Pawn->GetActorLocation()));
            return Finish(W);
        }
        Object Frame = Make();
        Frame->SetNumberField(TEXT("frame"),double(GFrameCounter));
        Frame->SetNumberField(TEXT("frameMs"),(Now-Last)*1000);
        Systems::Sample(W,Frame);
        Frame->SetNumberField(TEXT("usedMB"),FPlatformMemory::GetStats().UsedPhysical / 1048576.0);
        if (GGameThreadTime) Frame->SetNumberField(TEXT("gameMs"),FPlatformTime::ToMilliseconds(GGameThreadTime));
        if (GRenderThreadTime) Frame->SetNumberField(TEXT("renderMs"),FPlatformTime::ToMilliseconds(GRenderThreadTime));
        if (GDynamicRHI && !GUsingNullRHI)
        {
            uint32 Cycles = RHIGetGPUFrameCycles();
            if (Cycles) Frame->SetNumberField(TEXT("gpuMs"),FPlatformTime::ToMilliseconds(Cycles));
        }
        if (APlayerController* Player = W->GetFirstPlayerController())
        {
            if (APawn* Pawn = Player->GetPawn())
            {
                Frame->SetArrayField(TEXT("player"),XYZ(Pawn->GetActorLocation()));
                if (!Actions.IsEmpty() && W->GetNetMode()==NM_Standalone && W->WorldType==EWorldType::Game)
                {
                    const Object& Action = Actions[Frames.Num()]->AsObject();
                    if (Action)
                    {
                        Pawn->AddMovementInput(Pawn->GetActorForwardVector(),FMath::Clamp(Action->GetNumberField(TEXT("forward")),-1.,1.));
                        Pawn->AddMovementInput(Pawn->GetActorRightVector(),FMath::Clamp(Action->GetNumberField(TEXT("right")),-1.,1.));
                        if (auto* Character = Cast<ACharacter>(Pawn))
                        {
                            if (Action->GetBoolField(TEXT("jump"))) Character->Jump();
                            else Character->StopJumping();
                        }
                        Frame->SetObjectField(TEXT("input"),Action);
                    }
                }
            }
        }
        Add(Frames,Frame);
        Last = Now;
        if (Frames.Num() < Count || !Actions.IsEmpty()) return true;
        return Finish(W);
    }
public:
    void StartupModule() override
    {
        Live.Start();
#if WITH_EDITOR
        Panel.Start([this](){Start();});
#endif
        Ticker = FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateRaw(this,&FInspector::Tick));
        Command = IConsoleManager::Get().RegisterConsoleCommand(TEXT("GameEye.Capture"),
            TEXT("Record a local scene and frame sample under Saved/GameEye"),
            FConsoleCommandDelegate::CreateRaw(this,&FInspector::Start));
        FBlueprintCoreDelegates::OnScriptException.AddRaw(this,&FInspector::Exception);
        FBlueprintCoreDelegates::OnScriptProfilingEvent.AddRaw(this,&FInspector::Profile);
        Batch = FParse::Param(FCommandLine::Get(),TEXT("GameEyeCapture"));
        if (Batch) Start();
    }
    void ShutdownModule() override
    {
#if WITH_EDITOR
        Panel.Stop();
#endif
        FBlueprintCoreDelegates::OnScriptException.RemoveAll(this);
        FBlueprintCoreDelegates::OnScriptProfilingEvent.RemoveAll(this);
        FTSTicker::GetCoreTicker().RemoveTicker(Ticker);
        if (Command) IConsoleManager::Get().UnregisterConsoleObject(Command,false);
    }
};
}
IMPLEMENT_MODULE(GameEye::FInspector,GameEye)
#else
IMPLEMENT_MODULE(FDefaultModuleImpl,GameEye)
#endif

UGameEyeInspectCommandlet::UGameEyeInspectCommandlet()
{
    IsClient = false;
    IsServer = false;
    IsEditor = true;
    LogToConsole = true;
}

int32 UGameEyeInspectCommandlet::Main(const FString& Params)
{
#if WITH_EDITOR && !UE_BUILD_SHIPPING && !UE_BUILD_TEST
    FString Asset;
    if (!FParse::Value(*Params,TEXT("GameEyeMap="),Asset)) return 1;
    UWorld* World = UEditorLoadingAndSavingUtils::LoadMap(Asset);
    if (!World || World->GetOutermost()->GetName()!=Asset) return 2;
    auto Report = GameEye::Scene(World);
    Report->SetArrayField(TEXT("frames"),GameEye::Array());
    Report->SetArrayField(TEXT("events"),GameEye::Array());
    return GameEye::Save(Report,true) ? 0 : 3;
#else
    return 4;
#endif
}
