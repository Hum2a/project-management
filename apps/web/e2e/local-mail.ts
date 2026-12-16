import { createServer } from "node:http";
import { once } from "node:events";

// Test service only. The Worker gets a send-only binding. No external mail,
// readable HTTP mailbox, application logs or persistent OTP storage.
export async function localMail(address:string) {
  if (!/^[a-f0-9-]+@example\.invalid$/.test(address)) throw Error("Synthetic mailbox required");
  let pending = "";
  const capability = crypto.randomUUID();
  const server = createServer(async (request,response)=>{
    if (request.method!=="POST" || request.url!=="/deliver" || request.headers.authorization!==capability ||
        request.headers["content-length"]!=="8" || request.headers["x-recipient"]!==address) {
      response.writeHead(403).end();
      return;
    }
    let body = "";
    try {
      for await (const chunk of request) body+=chunk;
    } catch { response.destroy(); return; }
    if (!/^\d{8}$/.test(body) || pending) return response.writeHead(400).end();
    pending=body;
    response.writeHead(204).end();
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const bound = server.address();
  if (!bound || typeof bound==="string") throw Error("Missing loopback port");
  return {
    binding:{ async deliver(to:string,code:string) {
      const response = await fetch("http://127.0.0.1:"+bound.port+"/deliver",{
        method:"POST",body:code,redirect:"error",signal:AbortSignal.timeout(3000),
        headers:{authorization:capability,"x-recipient":to},
      });
      if (response.status!==204) throw Error("Delivery rejected");
    }},
    take() {
      const value=pending;
      pending="";
      if (!value) throw Error("No delivery");
      return value;
    },
    async close() {
      pending="";
      await new Promise<void>(resolve=>server.close(()=>resolve()));
    },
  };
}
