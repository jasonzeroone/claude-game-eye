#pragma once

#include "CoreMinimal.h"
#include "Commandlets/Commandlet.h"
#include "GameEyeInspectCommandlet.generated.h"

UCLASS()
class UGameEyeInspectCommandlet : public UCommandlet
{
    GENERATED_BODY()
public:
    UGameEyeInspectCommandlet();
    virtual int32 Main(const FString& Params) override;
};
