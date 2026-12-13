export const modes = { chat:'对话', image:'图片', video:'视频' } as const
export type Mode = keyof typeof modes
export interface Profile {
  id: string
  mode: Mode
  label: string
  provider: string
  protocol: string
  source: 'cloud' | 'local'
  endpoint: string
  model: string
  forgeHires?: boolean
}
export type Action =
  | { type:'list' }
  | { type:'save', profile:Profile, password:string, clear:boolean, useDefault:boolean }
  | { type:'default' | 'remove', id:string }

export type Catalog = {
  models: (Pick<Profile,'id'|'label'|'provider'|'mode'|'source'> & {
    personal?: Profile
    hasKey?: boolean
    isDefault: boolean
  })[]
  error?: string
}


export type ProbeInput={id:string}|{profile:Profile,password:string,clear:boolean,discover?:boolean}
export type ProbeResult={state:'ok'|'limited'|'error',message:string,ms?:number,ids?:string[]}
