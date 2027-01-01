// The gateway says where its tools reach it; the page itself is on the admin address.
let base = location.origin
export const setBase = (url: string) => { base = url }
export const gatewayBase = () => base
