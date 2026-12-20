import {it,expect,vi,afterEach} from "vitest";
import {render,screen,fireEvent,cleanup} from "@testing-library/react";
import OpeningDateCorrection from "../components/OpeningDateCorrection";
afterEach(()=>{cleanup();vi.restoreAllMocks();});
const props={member:{number:"TEST-42",name:"Test Member"},form:{openingBalanceId:42,effectiveDate:"2026-12-18"},
    reversal:{revision:"snapshot"},busy:false};
const state={options:[{date:"2026-10-20",label:"September 2026",first:"October 2026",id:4}],
    loans:[{type:"normal_loan",first:"November 2026",months:3}],canRequest:true};
function identify(){
    vi.spyOn(window,"confirm").mockReturnValue(true);
    fireEvent.change(screen.getByLabelText(/Confirm membership/),{target:{value:"TEST-42"}});
    fireEvent.change(screen.getByLabelText(/Reason/),{target:{value:"Verified closing register"}});
}
it("pairs September close with October and confirms identity",()=>{
    const submit=vi.fn();
    render(<OpeningDateCorrection {...props} state={state} submit={submit}/>);
    const button=screen.getByText("Submit date correction");
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Cooperative closing date"),{target:{value:"2026-10-20"}});
    expect(screen.getByText(/November 2026 to October 2026/)).toBeTruthy();
    identify();
    fireEvent.click(button);
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({action:"request",effectiveDate:"2026-10-20",firstPeriodId:4}));
});
it("requires independent review and sends only the stored request ID for the decision",()=>{
    const submit=vi.fn();
    const review={...state,last:{id:"15",action:"request",proposal:{date:"2026-10-20",firstName:"October 2026",reason:"Register"}}};
    const {rerender}=render(<OpeningDateCorrection {...props} state={review} submit={submit}/>);
    expect(screen.queryByText("Approve date correction")).toBeNull();
    rerender(<OpeningDateCorrection {...props} state={{...review,canDecide:true}} submit={submit}/>);
    expect(screen.queryByRole("combobox")).toBeNull();
    identify();
    fireEvent.click(screen.getByText("Approve date correction"));
    expect(submit.mock.calls[0][0]).toMatchObject({action:"approve",requestId:"15"});
    expect(submit.mock.calls[0][0]).not.toHaveProperty("effectiveDate");
});
