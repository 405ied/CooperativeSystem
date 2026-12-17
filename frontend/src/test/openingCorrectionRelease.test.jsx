import React from "react";
import {it,expect,vi,afterEach} from "vitest";
import {render,screen,fireEvent,cleanup,act} from "@testing-library/react";
import {MemoryRouter,Route,Routes} from "react-router-dom";
import Page from "../pages/MemberOpeningBalances";
import api from "../api/api";

vi.mock("../api/api",()=>({default:{get:vi.fn(),post:vi.fn()}}));
vi.mock("../layouts/DashboardLayout",()=>({default:({children})=>children}));
vi.mock("../components/RepaymentScheduleEditor",()=>({default:()=>null}));
afterEach(cleanup);
function mount(status,canDecide=false){
    api.get.mockResolvedValue({data:{member:{memberId:1,name:"Test Member",number:"TEST-1"},
        balance:{memberId:1,status,openingBalanceId:3},draftRevision:"revision",
        reversal:{last:{id:"7",action:"request"},revision:"revision",canDecide}}});
    render(<MemoryRouter initialEntries={["/1"]}><Routes><Route path="/:memberId" element={<Page/>}/></Routes></MemoryRouter>);
}
it("prevents wrong-member posting",async()=>{
    mount("draft");
    await screen.findByText(/Test Member/);
    vi.spyOn(window,"prompt").mockReturnValue("OTHER");
    fireEvent.click(screen.getByText("Post Verified Balances"));
    expect(api.post).not.toHaveBeenCalled();
});
it("does not offer self approval",async()=>{
    mount("posted");
    await screen.findByText("Reversal awaiting independent review");
    expect(screen.queryByText("Approve full reversal")).toBeNull();
});
it("requires the membership number and reason for approval",async()=>{
    mount("posted",true);
    const btn=await screen.findByText("Approve full reversal");
    expect(btn.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Retype the membership number"),{target:{value:"TEST-1"}});
    fireEvent.change(screen.getByLabelText(/Reason and supporting reference \(/),{target:{value:"Verified wrong profile"}});
    expect(btn.disabled).toBe(false);
});
it("keeps reversed records read only",async()=>{
    mount("reversed");
    await screen.findByText("Opening balance reversed");
    expect(screen.queryByText("Post Verified Balances")).toBeNull();
});

import {describe,beforeEach} from "vitest";
const REV_A="a".repeat(64);
const records=new Map();
function postedRecord(){return {member:{number:"TEST-101",name:"Test Person",memberId:101},balance:{memberId:101}}}
function endpoint(id){return "/opening-balances/members/"+id}
function mountPage(){
    api.get.mockImplementation(async()=>({data:records.get("101")}));
    render(<MemoryRouter initialEntries={["/101"]}><Routes><Route path="/:memberId" element={<Page/>}/></Routes></MemoryRouter>);
}
describe("OB2 replacement",()=>{
    beforeEach(()=>{vi.spyOn(window,"confirm").mockReturnValue(true)});
    function reversed(){
        const item=postedRecord();
        item.balance.status="reversed";
        item.balance.openingBalanceId=4;
        item.reversal={revision:REV_A,last:{id:"8",action:"approve",reference:"OPEN-REV-4"}};
        item.replacement={canRequest:true,canDecide:false,periods:[],today:"2026-12-17",last:null};
        records.set("101",item);
        return item;
    }
    const fill=(input,value)=>fireEvent.change(input,{target:{value}});
    const identify=()=>{
        fill(screen.getByLabelText("Retype the membership number"),"TEST-101");
        fill(screen.getByLabelText(/Reason and supporting reference/),"Verified against register");
    };
    it("requires fresh figures and sends an independent request without calling ordinary post",async()=>{
        reversed();
        mountPage();
        fireEvent.click(await screen.findByText("Create Corrected Opening Balance"));
        const fields=screen.getAllByLabelText(/^Corrected /).filter(el=>el.inputMode==="decimal");
        expect(fields).toHaveLength(10);
        expect(fields.every(el=>el.value==="")).toBe(true);
        const button=screen.getByText("Submit corrected balance for approval");
        expect(button.disabled).toBe(true);
        fields.forEach(el=>fill(el,"0"));
        fill(fields[0],"101.01");
        fill(screen.getByLabelText("Corrected source reference"),"TEST-2026");
        identify();
        expect(button.disabled).toBe(false);
        api.post.mockResolvedValue({data:{action:"request"}});
        await act(async()=>fireEvent.click(button));
        expect(api.post).toHaveBeenCalledWith(endpoint("101")+"/replacement",expect.objectContaining({
            action:"request",openingBalanceId:4,reversalId:"8",expectedRevision:REV_A,
            amounts:expect.objectContaining({ordinarySavings:"101.01"})
        }));
    });
    function pending(canDecide){
        const item=reversed();
        item.replacement.canDecide=canDecide;
        item.replacement.last={id:"10",action:"request",data:{proposal:{
            amounts:{ordinarySavings:"10.01",targetSavings:"0",shareCapital:"0",normalLoanOutstanding:"0",
                compassionLoanOutstanding:"0",internalBusinessOutstanding:"0",externalBusinessOutstanding:"0",
                otherMemberAsset:"0",otherMemberLiability:"0",developmentLevyArrears:"0"},
            effectiveDate:"2026-12-17",repaymentTerms:{},schedules:[],sourceReference:"TEST-2026",reason:"Synthetic correction"
        }}};
        return item;
    }
    it("shows a read-only proposal to its requester",async()=>{
        pending(false);
        mountPage();
        await screen.findByText("Awaiting independent approval");
        expect(screen.queryByText("Approve and post corrected balance")).toBeNull();
        expect(screen.queryByText("Create Corrected Opening Balance")).toBeNull();
    });
    it("submits only the reviewed request ID and decision, then shows its link",async()=>{
        pending(true);
        mountPage();
        const button=await screen.findByText("Approve and post corrected balance");
        identify();
        expect(button.disabled).toBe(false);
        records.set("101",{...postedRecord(),replacesOpeningId:4});
        api.post.mockResolvedValue({data:{action:"approve",reference:"OPEN-11"}});
        await act(async()=>fireEvent.click(button));
        expect(api.post.mock.calls[0][1]).toMatchObject({action:"approve",requestId:"10"});
        expect(api.post.mock.calls[0][1]).not.toHaveProperty("amounts");
        await screen.findByText(/replaces reversed OPEN-4/);
    });
    it("allows rejection but prevents posting a stale date",async()=>{
        pending(true).replacement.today="2026-12-18";
        mountPage();
        await screen.findByText("Awaiting independent approval");
        identify();
        expect(screen.getByText("Approve and post corrected balance").disabled).toBe(true);
        expect(screen.getByText("Reject correction").disabled).toBe(false);
    });
});
