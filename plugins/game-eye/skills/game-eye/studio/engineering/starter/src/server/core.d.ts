declare module '*core/game.mjs' {
  export function createGame(options:{seed:number}):{
    setTraits(traits:object):unknown;
    step(dt:number,input:{moveVector:{x:number;y:number};jumpPressed:boolean;jumpHeld:boolean;attackJustPressed:boolean}):{
      tick:number;player:{x:number;hp:number};
    };
  };
}
