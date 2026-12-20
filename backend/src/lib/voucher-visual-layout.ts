export type CardSize={width:number;height:number};
export type CardField='username'|'password'|'profile'|'price'|'validity'|'quota'|'duration'|'serial'|'network'|'agentContact'|'qr'|'custom';
export type CardElement={id:string;field:CardField;x:number;y:number;width:number;height:number;fontPt:number;fontFamily?:string;color:string;bold:boolean;align:'left'|'center'|'right';text:string};
