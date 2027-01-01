#if UNITY_EDITOR
using System;
using System.Linq;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.UIElements;

namespace GameEye.Unity5
{
    public sealed class GameEyePanel : EditorWindow
    {
        GameEye.Unity5.Review report;
        TextField workload, filter;
        Label summary, status;
        ScrollView results;

        [MenuItem("Tools/Game Eye/Project review")]
        public static void ShowPanel()
        {
            var window=GetWindow<GameEyePanel>();
            window.titleContent=new GUIContent("Game Eye");
            window.minSize=new Vector2(340,250);
        }

        // Also callable with -executeMethod on a disposable project.
        public static void Export()
        {
            Debug.Log("Game Eye review saved to "+GameEye.Unity5.Review.Capture("").Save());
        }

        static Label Row(string text)
        {
            var row=new Label(text){enableRichText=false};
            row.style.whiteSpace=WhiteSpace.Normal;
            row.style.marginBottom=5;
            return row;
        }

        public void CreateGUI()
        {
            var root=rootVisualElement;
            root.Clear();
            root.style.paddingLeft=root.style.paddingRight=10;
            root.style.paddingTop=10;
            var title=Row("Project review");
            title.style.fontSize=18;
            title.style.unityFontStyleAndWeight=FontStyle.Bold;
            root.Add(title);
            root.Add(Row("Inspect saved assets in a disposable project. Previewing scenes can run Editor callbacks."));
            workload=new TextField("Memory workload"){maxLength=120,tooltip="Use the same label for comparable snapshots. Defaults to the current scene path."};
            root.Add(workload);
            root.Add(new Button(()=>{
                try{Review();}
                catch(Exception ex){status.text="Review failed. "+ex.Message;Debug.LogException(ex);}
            }){text="Inspect project and export",name="inspect"});
            status=Row("");
            root.Add(status);
            summary=Row("");
            root.Add(summary);
            filter=new TextField("Filter findings");
            filter.RegisterValueChangedCallback(_=>Display());
            root.Add(filter);
            results=new ScrollView();
            results.style.flexGrow=1;
            root.Add(results);
            Display();
        }

        public string Review()
        {
            report=null;
            Display();
            report=GameEye.Unity5.Review.Capture(workload.value);
            var file=report.Save();
            status.text="Saved "+file;
            Display();
            return file;
        }

        void Display()
        {
            results.Clear();
            summary.text="";
            if(report==null)return;
            summary.text=$"{report.assets.Count} assets · {report.objects} objects · {report.states} states · {report.issues.Count} findings · {report.omissions.Count} incomplete checks";
            foreach(var missing in report.omissions.Take(10))results.Add(Row("Incomplete · "+missing));
            int shown=0;
            for(int i=0;i<report.issues.Count;i++)
            {
                int index=i;
                var issue=report.issues[i];
                var text=$"{issue.code} · {issue.description}\n{issue.path}  {issue.@object}  {issue.field}";
                if(text.IndexOf(filter.value??"",StringComparison.OrdinalIgnoreCase)<0)continue;
                if(++shown>200){results.Add(Row("Showing 200 results. Narrow the filter or review the full export."));break;}
                var card=new VisualElement();
                card.style.marginTop=8;
                card.style.borderLeftWidth=3;
                card.style.borderLeftColor=issue.warning?new Color(.95f,.68f,.15f):new Color(.9f,.25f,.2f);
                card.style.paddingLeft=6;
                card.Add(Row((issue.warning?"Warning · ":"Error · ")+text));
                card.Add(new Button(()=>Locate(index)){name="locate",text="Select affected object or asset"});
                results.Add(card);
            }
        }

        public void Locate(int index)
        {
            var issue=report.issues[index];
            if(issue.path.EndsWith(".unity",StringComparison.OrdinalIgnoreCase)&&
                !SceneManager.GetSceneByPath(issue.path).isLoaded&&!EditorApplication.isPlaying)
            {
                if(!EditorUtility.DisplayDialog("Open scene additively?",issue.path,"Open and select","Cancel"))return;
                EditorSceneManager.OpenScene(issue.path,OpenSceneMode.Additive);
            }
            var target=GlobalObjectId.TryParse(issue.globalId??"",out var id)?
                GlobalObjectId.GlobalObjectIdentifierToObjectSlow(id):null;
            if(!target)target=AssetDatabase.LoadMainAssetAtPath(issue.path);
            if(!target){status.text="Target no longer available. Run the review again.";return;}
            Selection.activeObject=target;
            EditorGUIUtility.PingObject(target);
        }
    }
}
#endif
