import { test, expect } from "../fixtures.ts";
import { logIn, openSettings, pageErrors } from "../helpers.ts";
import { chatSchema } from "../../src/chat-schemas";

test.use({ scenario: "workspace" });

async function openNotifications(page: import("@playwright/test").Page) {
  await openSettings(page);
  await page.getByRole("link", { name: "Notifications", exact: true }).click();
  await expect(page.getByRole("heading", {name:"Notifications",exact:true,level:1})).toBeFocused();
}
// Keep worker registration real; model the OS permission and delivery boundary.
async function observeDelivery(page: import("@playwright/test").Page) {
  await page.addInitScript(()=>{
    Object.defineProperty(Notification,"permission",{get:()=>"granted",configurable:true});
    Notification.requestPermission=()=>Promise.resolve("granted");
    ServiceWorkerRegistration.prototype.showNotification=async function(title, options) {
      const previous=JSON.parse(sessionStorage.getItem("delivered-notifications") ?? "[]") as unknown[];
      sessionStorage.setItem("delivered-notifications",JSON.stringify([...previous,{title,body:options?.body,tag:options?.tag,data:options?.data}]));
    };
  });
}
async function delivered(page: import("@playwright/test").Page) {
  return page.evaluate(()=>JSON.parse(sessionStorage.getItem("delivered-notifications") ?? "[]") as {title:string;body:string;tag:string;data:unknown}[]);
}

test("system notifications register, test, persist, and turn off", async ({page},testInfo) => {
  const errors=pageErrors(page);
  await observeDelivery(page);
  await logIn(page);
  await openNotifications(page);
  const toggle=page.getByRole("switch",{name:"System notifications",exact:true});
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await page.getByRole("button",{name:"Send test notification",exact:true}).click();
  await expect.poll(()=>delivered(page)).toEqual([{title:"Flora",body:"Test notification",tag:"flora-test",data:{href:"/#chats"}}]);
  await page.reload();
  await expect(toggle).toBeChecked();
  await expect(page.getByRole("link",{name:"Settings",exact:true})).toBeVisible();
  for (const width of [1440,375]) {
    await page.setViewportSize({width,height:900});
    for (const theme of ["dark","light"]) {
      await page.evaluate(dark=>document.documentElement.classList.toggle("dark",dark),theme==="dark");
      expect(await page.locator("#main-content").evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
      await expect(page.getByRole("button",{name:"Send test notification",exact:true})).toBeInViewport();
      await page.screenshot({animations:"disabled",path:testInfo.outputPath(`notifications-${width}-${theme}.png`)});
    }
  }
  await page.evaluate(()=>{
    const show=ServiceWorkerRegistration.prototype.showNotification;
    let fail=true;
    ServiceWorkerRegistration.prototype.showNotification=function(title,options) {
      if(fail) {fail=false;return Promise.reject(new Error("Delivery unavailable"));}
      return show.call(this,title,options);
    };
  });
  await page.getByRole("button",{name:"Send test notification",exact:true}).click();
  await expect(page.getByRole("alert")).toContainText("Could not send a system notification");
  await page.getByRole("button",{name:"Send test notification",exact:true}).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.evaluate(()=>{Object.defineProperty(Notification,"permission",{get:()=>"denied",configurable:true});});
  await page.getByRole("button",{name:"Send test notification",exact:true}).click();
  await expect(page.getByRole("switch",{name:"System notifications",exact:true})).not.toBeChecked();
  await expect(page.getByText("Blocked",{exact:true})).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("browser’s site settings");
  await page.reload();
  await expect(toggle).toBeChecked();
  await page.evaluate(()=>sessionStorage.removeItem("delivered-notifications"));
  await toggle.uncheck();
  await page.getByRole("button",{name:"Send test notification",exact:true}).click();
  await expect(page.getByRole("button",{name:"Send test notification",exact:true})).toBeEnabled();
  expect(await delivered(page)).toEqual([]);
  await page.reload();
  await expect(toggle).not.toBeChecked();
  expect(errors).toEqual([]);
});

test("permission denial and unavailable browsers keep controls honest", async ({page}) => {
  await page.addInitScript(()=>{
    Object.defineProperty(Notification,"permission",{get:()=>"denied",configurable:true});
    Notification.requestPermission=()=>Promise.resolve("denied");
  });
  await logIn(page);
  await openNotifications(page);
  await expect(page.getByText("Blocked",{exact:true})).toBeVisible();
  await page.getByRole("switch",{name:"System notifications",exact:true}).click();
  await expect(page.getByRole("alert")).toContainText("browser’s site settings");
  await expect(page.getByRole("switch",{name:"System notifications",exact:true})).not.toBeChecked();
  await page.evaluate(()=>{Object.defineProperty(window,"Notification",{value:undefined});window.dispatchEvent(new Event("focus"));});
  await expect(page.getByRole("switch",{name:"System notifications",exact:true})).toBeDisabled();
  await expect(page.getByText("Unavailable",{exact:true})).toBeVisible();
});

test("attention and failure events deliver once with the correct chat destination",async({page})=>{
  await observeDelivery(page);
  await logIn(page);
  const response=await page.request.get("/api/chats");
  const chats=chatSchema.array().parse(await response.json());
  const chat=chats[0];
  expect(chat).toBeDefined();
  if (!chat) throw new Error("Fixture chat missing");
  let sequence=100000;
  let polls=0;
  let kind="";
  let status="waiting";
  await page.route("**/api/notifications*",async route=>{
    polls++;
    await route.fulfill({json:{chats:[{...chat,Status:status}],cursor:sequence,completions:[],notifications:kind?[{ChatID:chat.ID,Sequence:sequence,Kind:kind}]:[]}});
  });
  await page.goto("/#settings/notifications");
  const toggle=page.getByRole("switch",{name:"System notifications",exact:true});
  await expect.poll(()=>polls).toBeGreaterThan(0);
  await toggle.click();await expect(toggle).toBeChecked();
  for(const [nextKind,title,nextStatus] of [
    ["notification.question","Answer needed","waiting"],
    ["notification.approval","Approval needed","waiting"],
    ["turn.failed","Chat failed","failed"],
    ["turn.completed","Work complete","idle"],
  ]) {
    kind=nextKind!;status=nextStatus!;sequence++;
    await expect.poll(async()=>(await delivered(page)).some(item=>item.title===title&&item.data!==undefined)).toBe(true);
    const card=page.getByRole("region",{name:"Chat notifications",exact:true}).getByRole("listitem").filter({hasText:title!});
    await expect(card).toHaveCount(1);
    const native=(await delivered(page)).filter(item=>item.title===title);
    expect(native).toHaveLength(1);
    expect(native[0]?.data).toEqual({href:`/#chats/${chat.PublicID}`});
    await card.getByRole("button",{name:"Dismiss notification",exact:true}).click();
    await expect(card).toHaveCount(0);
  }
  await page.reload();
  await expect(page.getByRole("region",{name:"Chat notifications",exact:true}).getByRole("listitem")).toHaveCount(0);

});
