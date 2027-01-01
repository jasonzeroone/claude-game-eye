import {writeFileSync} from 'node:fs';
import {join} from 'node:path';

export function automation({name,map,classes},capture,ctx){
  const identifier=s=>typeof s==='string'&&/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(s);
  const rows=Object.entries(classes??{});
  if(!ctx.out||!identifier(name)||typeof map!=='string'||map.length>240||!/^\/(Game|Engine)(\/[A-Za-z0-9_]+)+$/.test(map)||
    map.split('/').at(-1)!==capture.map?.replace(/^UEDPIE_\d+_/,'')||!rows.length||rows.length>100||
    rows.some(([c,n])=>!identifier(c)||!Number.isInteger(n)||n<1||n>25000))
    throw Error('Automation requires an output directory, a simple test name, matching map package and positive class minima');
  const test='GameEye'+name,path=test+'.cpp';
  const checks=rows.map(([c,n])=>'    TestTrue(TEXT("Expected at least '+n+' '+c+'"), Counts.FindRef(TEXT("'+c+'")) >= '+n+');').join('\n');
  writeFileSync(join(ctx.out,path),`// Generated map assertions. Review before compiling in an isolated editor module.
#include "CoreMinimal.h"
#if WITH_EDITOR && WITH_DEV_AUTOMATION_TESTS
#include "Editor.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "Misc/AutomationTest.h"

IMPLEMENT_SIMPLE_AUTOMATION_TEST(F${test}, "GameEye.Generated.${name}",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool F${test}::RunTest(const FString& Parameters)
{
    UWorld* World=GEditor?GEditor->GetEditorWorldContext().World():nullptr;
    if (!TestNotNull(TEXT("Open an editor map"),World)) return false;
    if (!TestEqual(TEXT("Expected map"),World->GetOutermost()->GetName(),FString(TEXT("${map}")))) return false;
    TMap<FString,int32> Counts;
    for (TActorIterator<AActor> It(World); It; ++It)
        ++Counts.FindOrAdd(It->GetClass()->GetName());
${checks}
    return !HasAnyErrors();
}
#endif
`,{flag:'wx'});
  return {path,label:'Unreal Automation Framework test source'};
}
