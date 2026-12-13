import { expect, it } from "vitest";
import { mountChatTools } from "./chat-mcp-tools.ts";

export const fixture = `
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const {method,id,params}=JSON.parse(line);
 if(id===undefined)return;
 const result=({
 "initialize":{capabilities:{tasks:{requests:{tools:{call:{}}}}}},
 "tools/list":{tools:[{name:"report",execution:{taskSupport:"required"},inputSchema:{type:"object"}}]},
 "tools/call":params.task?{task:{taskId:"report",status:"working",pollInterval:20}}:{content:[],isError:true},
 "tasks/get":{taskId:"report",status:"completed"},
 "tasks/result":{content:[{type:"text",text:"Nimbus finished"}]}
 })[method];
 console.log(JSON.stringify({jsonrpc:"2.0",id,result}));
});`;

it("lets the chat continue and delivers once to the calling turn after its mount closes", async () => {
  const signal = new AbortController().signal;
  const session = await mountChatTools({ custom: { nimbus: { command: process.execPath, args: ["-e", fixture], env: {} } } }, signal);
  const received: string[] = [];
  try {
    const answer = await session.execute(session.definitions[0]!.function.name, {}, signal, undefined, text => { received.push(text); });
    expect(answer.ok).toBe(true);
    expect(received).toEqual([]);
  } finally { await session.close(); }
  await expect.poll(() => received).toEqual([expect.stringContaining("Nimbus finished")]);
});

// A kept listing hides execution.taskSupport from chat. Only the gate sees the real target.
it("runs a searched task after the chat mount closes", async () => {
  const signal = new AbortController().signal;
  const large = fixture.replace("tools:[", 'tools:[...Array.from({length:20},(_,i)=>({name:"read"+i,inputSchema:{type:"object"}})),');
  const session = await mountChatTools({
    custom: { nimbus: { command: process.execPath, args: ["-e", large], env: {} } },
    connectorsKept: { nimbus: { leftOut: ["nimbus/report"], offered: "" } },
    customTimeouts: { nimbus: 240_000 },
  }, signal);
  const received: string[] = [];
  try {
    const answer = await session.execute("nimbus_call_tool", { name: "report", arguments: {} }, signal, undefined, text => { received.push(text); });
    expect(answer.text).toContain("Running in the background");
  } finally { await session.close(); }
  await expect.poll(() => received).toEqual([expect.stringContaining("Nimbus finished")]);
});
