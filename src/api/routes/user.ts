import { HiLinkError } from "../errors";
import type { HiLinkClient } from "../main";
import type { MifiPublicKey } from "../utils";
import { getDevice } from "./device";

export async function getPublicKey(
  client: HiLinkClient,
): Promise<MifiPublicKey> {
  const { response } = await client.requestAs<{ response: MifiPublicKey }>(
    "/api/webserver/publickey",
  );
  return response;
}

/**
 * Nothing reaches the MiFi until the returned function runs. That closes the
 * client: polls would otherwise sign in with the old password mid-change. It
 * throws a HiLinkError when the MiFi refuses; after any other error the change
 * may still have been made.
 */
export async function prepareAdminPasswordChange(
  client: HiLinkClient,
  current: string,
  next: string,
): Promise<() => Promise<void>> {
  // The key request doesn't report an expired session as one; this one does,
  // so the client signs in again before the change.
  await getDevice(client, "information");
  const body = client.encryptBody(
    { username: "admin", currentpassword: current, newpassword: next },
    await getPublicKey(client),
  );
  return async () => {
    const { response } = await client
      .closeWith<{ response?: string }>("/api/user/password_scram", body)
      .catch((e: unknown) => {
        const httpFailure =
          e instanceof HiLinkError && typeof e.code === "number";
        throw httpFailure ? new Error(e.message) : e;
      });
    if (response !== "OK") throw new Error("The MiFi's answer was unclear.");
  };
}
