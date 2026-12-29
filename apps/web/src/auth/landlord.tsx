import { useState } from "react";
import { forgetReturn, readReturn, rememberReturn } from "../nav";

// A landlord or letting agent signs in with the same account as anyone else.
// All that differs is where they land: their own side of Commune, at
// /operators, in place of a commune.

const LANDLORD_SIDE = "/operators";

export function useLandlordSignIn(): { landlord: boolean; choose: (landlord: boolean) => void } {
  const [landlord, setLandlord] = useState(() => readReturn()?.startsWith(LANDLORD_SIDE) ?? false);
  return {
    landlord,
    choose: (next) => {
      if (next) rememberReturn(LANDLORD_SIDE);
      else forgetReturn();
      setLandlord(next);
    },
  };
}

export function LandlordChoice({ landlord, choose }: { landlord: boolean; choose: (landlord: boolean) => void }) {
  return <p className="commune-auth-foot">
    {landlord ? "Not a landlord? " : "Landlord or letting agent? "}
    <button className="commune-auth-link" type="button" onClick={() => choose(!landlord)}>{landlord ? "Go to your commune" : "Use your landlord account"}</button>
  </p>;
}
