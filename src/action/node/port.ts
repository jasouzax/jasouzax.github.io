import { createServer } from "node:net"
import { once } from "node:events"
export async function available_node_port():Promise<number>{
    const reservation=createServer();reservation.listen(0,"127.0.0.1");await once(reservation,"listening")
    const port=(reservation.address() as {port:number}).port
    await new Promise<void>((resolve,reject)=>reservation.close(error=>error?reject(error):resolve()))
    return port
}
