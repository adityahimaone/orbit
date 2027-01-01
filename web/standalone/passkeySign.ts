// On the gateway's own page the login is the proof: no passkey can belong to an address on one
// machine. Keys of agents are still made here, and only their hash is sent.
export { newKey } from '../src/parts/agentKey'
export const sign = async (_gateway: string, _keys: string[], _text: string) => ({})
