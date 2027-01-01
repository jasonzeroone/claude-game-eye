#if UNITY_EDITOR
using UnityEngine;

// Add to one player in a disposable test scene. A custom game can derive from
// this class and forward the direction to its own simulation in ApplyInput.
public class GameEyeLivePawn : MonoBehaviour
{
    public Vector3 direction { get; private set; }
    public int remaining { get; private set; }
    public bool jump { get; private set; }
    public float metresPerSecond = 5;
    public bool interrupted { get; private set; }
    double deadline;
    public void Drive(Vector3 input, int frames, bool leap)
    {
        interrupted=false;
        direction=Vector3.ClampMagnitude(input,1);
        jump=leap;
        remaining=Mathf.Clamp(frames,0,60);
        deadline=Time.realtimeSinceStartupAsDouble+4;
    }
    protected virtual void ApplyInput(Vector3 input,bool leap)
    {
        var motor=GetComponent<CharacterController>();
        if (!motor || !motor.enabled || leap) { interrupted=true; return; }
        motor.Move(input * Mathf.Clamp(metresPerSecond,0,30) * Time.deltaTime);
    }
    protected virtual void Update()
    {
        if (remaining<1) return;
        if (Time.realtimeSinceStartupAsDouble>deadline) interrupted=true;
        if (!interrupted) ApplyInput(direction,jump);
        remaining=interrupted ? 0 : remaining-1;
    }
}
#endif
