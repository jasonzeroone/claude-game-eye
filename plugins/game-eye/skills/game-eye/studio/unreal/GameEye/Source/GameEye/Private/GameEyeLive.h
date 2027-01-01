#pragma once

#include "CoreMinimal.h"
#include "EngineUtils.h"
#include "Dom/JsonObject.h"
#include "GameFramework/Character.h"
#include "GameFramework/PlayerController.h"
#include "Kismet/GameplayStatics.h"
#include "UnrealClient.h"
#include "DrawDebugHelpers.h"
#include "RenderTimer.h"
#include "DynamicRHI.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#if WITH_EDITOR
#include "Editor.h"
#endif

namespace GameEye
{
// Local opt-in only. The inbox never accepts paths, arbitrary console input or source code.
class FLive
{
    using FRow = TSharedPtr<FJsonObject>;
    using FRows = TArray<TSharedPtr<FJsonValue>>;
    bool Enabled=false, Disposable=false, Armed=false, Overlay=false, StopOnFault=false;
    FString Session, Dir, Ack, Error, Fault, Selection, Pending;
    TWeakObjectPtr<UWorld> World;
    TWeakObjectPtr<AActor> Highlight;
    double Next=0, Last=0, FaultFrame=-1, StepDeadline=0;
    int32 Remaining=0;
    FVector Axis=FVector::ZeroVector;
    bool Jump=false;

    static FString Id(AActor* A) { return A ? FString::FromInt(A->GetUniqueID()) : FString(); }
    static double NowMs()
    {
        const FDateTime Utc=FDateTime::UtcNow();
        return double(Utc.ToUnixTimestamp())*1000+Utc.GetMillisecond();
    }
    static FRows Position(const FVector& V)
    {
        return { MakeShared<FJsonValueNumber>(V.X*.01), MakeShared<FJsonValueNumber>(V.Z*.01),
            MakeShared<FJsonValueNumber>(V.Y*.01) };
    }
    static FRow Numeric(const TCHAR* Name,double Value)
    {
        auto Result=MakeShared<FJsonObject>();
        Result->SetStringField(TEXT("name"),Name);
        Result->SetNumberField(TEXT("value"),Value);
        return Result;
    }
    static FRow Describe(AActor* Actor)
    {
        FRow Data=MakeShared<FJsonObject>();
        Data->SetStringField(TEXT("id"),Id(Actor));
        Data->SetStringField(TEXT("name"),Actor->GetName());
        Data->SetStringField(TEXT("kind"),Actor->GetClass()->GetName());
        Data->SetStringField(TEXT("parent"),Id(Actor->GetAttachParentActor()));
        FVector Origin,Extent;
        Actor->GetActorBounds(false,Origin,Extent);
        Data->SetArrayField(TEXT("center"),Position(Origin));
        Data->SetArrayField(TEXT("size"),Position(Extent*2));
        FRows Vars,Issues;
        Vars.Add(MakeShared<FJsonValueObject>(Numeric(TEXT("speedMps"),Actor->GetVelocity().Size()*.01)));
        Vars.Add(MakeShared<FJsonValueObject>(Numeric(TEXT("collision"),Actor->GetActorEnableCollision()?1:0)));
        Vars.Add(MakeShared<FJsonValueObject>(Numeric(TEXT("tick"),Actor->IsActorTickEnabled()?1:0)));
        for (const TCHAR* Key : {TEXT("Health"),TEXT("Mana"),TEXT("Stamina"),TEXT("Ammo"),TEXT("Score")})
        {
            const auto* Prop=FindFProperty<FNumericProperty>(Actor->GetClass(),Key);
            if (!Prop || Prop->ArrayDim!=1 || (!Prop->IsFloatingPoint()&&!Prop->IsInteger())) continue;
            const void* Ptr=Prop->ContainerPtrToValuePtr<void>(Actor);
            const double N=Prop->IsFloatingPoint()?Prop->GetFloatingPointPropertyValue(Ptr):double(Prop->GetSignedIntPropertyValue(Ptr));
            if (FMath::IsFinite(N)) Vars.Add(MakeShared<FJsonValueObject>(Numeric(Key,N)));
        }
        if (Actor->GetActorScale3D().GetAbsMin()<.0001)
            Issues.Add(MakeShared<FJsonValueString>(TEXT("Scale is nearly zero")));
        TInlineComponentArray<UStaticMeshComponent*> Meshes;
        Actor->GetComponents(Meshes);
        for (const auto* Mesh : Meshes)
        {
            if (!Mesh->GetStaticMesh() && Mesh->IsVisible())
            {
                Issues.Add(MakeShared<FJsonValueString>(TEXT("Visible component has no static mesh")));
                break;
            }
        }
        Data->SetArrayField(TEXT("issues"),Issues);
        Data->SetArrayField(TEXT("variables"),Vars);
        return Data;
    }
    bool PathsSafe() const
    {
        auto& Files=IFileManager::Get();
        if (Files.IsSymlink(*Dir) || Files.IsSymlink(*FPaths::GetPath(Dir))) return false;
        for (const TCHAR* Name : {TEXT("state.tmp"),TEXT("state.json"),TEXT("preview.png"),TEXT("command.json")})
            if (Files.IsSymlink(*(Dir/Name))) return false;
        return true;
    }
    void Publish(UWorld* W,APawn* Pawn,double FrameMs)
    {
        FRow Data=MakeShared<FJsonObject>();
        Data->SetStringField(TEXT("engine"),TEXT("Unreal"));
        Data->SetStringField(TEXT("session"),Session);
        Data->SetStringField(TEXT("lastRequest"),Ack);
        Data->SetStringField(TEXT("error"),Error);
        Data->SetStringField(TEXT("fault"),Fault);
        Data->SetStringField(TEXT("selected"),Selection);
        Data->SetStringField(TEXT("scene"),W->GetMapName());
        Data->SetNumberField(TEXT("updated"),NowMs());
        Data->SetNumberField(TEXT("frame"),double(GFrameCounter));
        Data->SetNumberField(TEXT("faultFrame"),FaultFrame);
        Data->SetNumberField(TEXT("frameMs"),FrameMs);
        Data->SetNumberField(TEXT("memoryMB"),FPlatformMemory::GetStats().UsedPhysical/1048576.);
        if (GGameThreadTime) Data->SetNumberField(TEXT("cpuMs"),FPlatformTime::ToMilliseconds(GGameThreadTime));
        if (GDynamicRHI && !GUsingNullRHI)
        {
            const uint32 Cycles=RHIGetGPUFrameCycles();
            if (Cycles) Data->SetNumberField(TEXT("gpuMs"),FPlatformTime::ToMilliseconds(Cycles));
        }
        Data->SetBoolField(TEXT("paused"),UGameplayStatics::IsGamePaused(W));
        Data->SetBoolField(TEXT("playing"),W->IsGameWorld() && W->HasBegunPlay());
        Data->SetBoolField(TEXT("disposable"),Disposable);
        Data->SetBoolField(TEXT("armed"),Armed);
        Data->SetBoolField(TEXT("overlay"),Overlay);
        if (Pawn) Data->SetArrayField(TEXT("player"),Position(Pawn->GetActorLocation()));
        FRows Objects;
        for (TActorIterator<AActor> It(W); It; ++It)
        {
            if (Objects.Num()==512) { Data->SetBoolField(TEXT("truncated"),true); break; }
            if (IsValid(*It)) Objects.Add(MakeShared<FJsonValueObject>(Describe(*It)));
        }
        Data->SetArrayField(TEXT("objects"),Objects);
        FString Text;
        auto Writer=TJsonWriterFactory<TCHAR,TCondensedJsonPrintPolicy<TCHAR>>::Create(&Text);
        if (FJsonSerializer::Serialize(Data.ToSharedRef(),Writer) &&
            FFileHelper::SaveStringToFile(Text,*(Dir/TEXT("state.tmp")),FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM))
            IFileManager::Get().Move(*(Dir/TEXT("state.json")),*(Dir/TEXT("state.tmp")),true);
        if (Overlay && GEngine && !GUsingNullRHI)
        {
            GEngine->AddOnScreenDebugMessage(841241,0.5f,FColor::Cyan,FString::Printf(
                TEXT("Game Eye | %s | %.2f ms | %d actors | %s"),*W->GetMapName(),FrameMs,Objects.Num(),*Fault));
            if (AActor* Actor=Highlight.Get())
            {
                FVector P,D; Actor->GetActorBounds(false,P,D);
                DrawDebugBox(W,P,D,FColor::Orange,false,.3f);
            }
        }
    }
    void Read(UWorld* W,APawn* Pawn)
    {
        FString Text;
        const FString Cmd=Dir/TEXT("command.json");
        auto& Files=IFileManager::Get();
        if (!Disposable || !Files.FileExists(*Cmd) || Files.FileSize(*Cmd)>4096 ||
            !FFileHelper::LoadFileToString(Text,*Cmd)) return;
        FRow Data;
        if (!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text),Data) || !Data ||
            !Files.Delete(*Cmd)) return;
        FString Req,Sid,Op;
        double Expiry=0;
        if (!Data->TryGetStringField(TEXT("session"),Sid) || Sid!=Session ||
            !Data->TryGetStringField(TEXT("request"),Req) || Req.Len()!=32 || Req==Ack ||
            !Data->TryGetStringField(TEXT("op"),Op) ||
            !Data->TryGetNumberField(TEXT("expires"),Expiry) || Expiry<NowMs() || Expiry>NowMs()+5000) return;
        Ack=Req; Error.Reset(); Next=0;
        if (Op==TEXT("overlayOn") || Op==TEXT("overlayOff")) Overlay=Op==TEXT("overlayOn");
        else if (Op==TEXT("arm") || Op==TEXT("disarm")) Armed=Op==TEXT("arm");
        else if (Op==TEXT("select"))
        {
            FString Target;
            Data->TryGetStringField(TEXT("id"),Target);
            for (TActorIterator<AActor> It(W); It; ++It)
            {
                if (Id(*It)!=Target) continue;
                Selection=Target; Highlight=*It;
#if WITH_EDITOR
                if (GEditor && (W->WorldType==EWorldType::Editor || W->WorldType==EWorldType::PIE))
                {
                    GEditor->SelectNone(false,true);
                    GEditor->SelectActor(*It,true,true);
                }
#endif
                return;
            }
            Error=TEXT("Actor unavailable");
        }
        else if (Op==TEXT("capture") && !GUsingNullRHI && W->GetGameViewport())
            FScreenshotRequest::RequestScreenshot(Dir/TEXT("preview.png"),false,false);
        else if (Op==TEXT("step") && Pawn && !UGameplayStatics::IsGamePaused(W))
        {
            double X,Z,Steps;
            if (!Data->TryGetNumberField(TEXT("x"),X)||!Data->TryGetNumberField(TEXT("z"),Z)||
                FMath::Abs(X)>1 || FMath::Abs(Z)>1 || !Data->TryGetNumberField(TEXT("frames"),Steps)||
                Steps<1 || Steps>60 || Steps!=int32(Steps) || !Data->TryGetBoolField(TEXT("jump"),Jump) ||
                (Jump && !Pawn->IsA<ACharacter>()))
            { Error=TEXT("Invalid movement");return; }
            Axis=FVector(X,Z,0).GetClampedToMaxSize(1);
            Pending=Req; Ack.Reset(); Remaining=int32(Steps); StepDeadline=FPlatformTime::Seconds()+4;
        }
        else if ((Op==TEXT("pause") || Op==TEXT("resume")) && W->IsGameWorld())
        {
            if (!UGameplayStatics::SetGamePaused(W,Op==TEXT("pause"))) Error=TEXT("Game pause refused");
        }
        else Error=TEXT("Unavailable command in this world");
    }
public:
    void Start()
    {
        Enabled=FParse::Param(FCommandLine::Get(),TEXT("GameEyeLive")) && !IsRunningCommandlet();
        Disposable=FParse::Param(FCommandLine::Get(),TEXT("GameEyeDisposable"));
        if (!Enabled) return;
        Dir=FPaths::ConvertRelativePathToFull(FPaths::ProjectDir()/TEXT(".eye/live"));
        Enabled=PathsSafe() && IFileManager::Get().MakeDirectory(*Dir,true);
    }
    void Signal(const UObject* Context,const TCHAR* Type)
    {
        if (!Enabled || !IsInGameThread() || !Context || !World.IsValid() || Context->GetWorld()!=World.Get()) return;
        Fault=Type; FaultFrame=double(GFrameCounter);
        StopOnFault=Armed;
    }
    void Tick()
    {
        if (!Enabled || !GEngine) return;
        UWorld* W=nullptr;
        for (const auto& Ctx:GEngine->GetWorldContexts())
        {
            if (Ctx.WorldType==EWorldType::Editor) W=Ctx.World();
            if (Ctx.WorldType==EWorldType::Game || Ctx.WorldType==EWorldType::PIE) { W=Ctx.World(); break; }
        }
        if (!W || (W->IsGameWorld() && (!W->HasBegunPlay() || W->GetNetMode()!=NM_Standalone))) return;
        const double Time=FPlatformTime::Seconds(),Ms=(Time-Last)*1000.;
        Last=Time;
        if (World.Get()!=W)
        {
            World=W; Session=FGuid::NewGuid().ToString(EGuidFormats::Digits).ToLower(); Selection.Reset();
            Ack.Reset(); Pending.Reset(); Remaining=0; Fault.Reset(); FaultFrame=-1; Armed=StopOnFault=false;
            return;
        }
        if (Time>=Next && !PathsSafe()) { Enabled=false; return; }
        if (StopOnFault) { StopOnFault=false; UGameplayStatics::SetGamePaused(W,true); Next=0; }
        auto* Controller=W->GetFirstPlayerController();
        APawn* Pawn=Controller?Controller->GetPawn():nullptr;
        if (!Pending.IsEmpty())
        {
            if (!Pawn || Time>StepDeadline || UGameplayStatics::IsGamePaused(W))
            { Remaining=0; Error=TEXT("Movement interrupted"); }
            if (Remaining>0)
            {
                Pawn->AddMovementInput(Axis);
                if (auto* Hero=Cast<ACharacter>(Pawn)) { if (Jump) Hero->Jump(); else Hero->StopJumping(); }
                --Remaining;
            }
            else
            {
                if (auto* Hero=Cast<ACharacter>(Pawn)) Hero->StopJumping();
                Ack=Pending; Pending.Reset(); Next=0;
            }
        }
        else if (Time>=Next) Read(W,Pawn);
        if (Time>=Next) { Next=Time+.18; Publish(W,Pawn,Ms); }
    }
};
}
