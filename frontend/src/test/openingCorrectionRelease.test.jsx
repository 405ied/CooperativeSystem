import React from "react";
import {it,expect,vi,afterEach} from "vitest";
import {render,screen,fireEvent,cleanup} from "@testing-library/react";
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
