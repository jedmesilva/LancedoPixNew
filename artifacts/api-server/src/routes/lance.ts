import { Router, type IRouter } from "express";
import {
  ApiErrorBody,
  GetCreditPackagesResponse,
  GetLanceStateResponse,
  PostLanceActionBody,
  PostLanceActionResponse,
} from "@workspace/api-zod";
import { applyLanceAction, getLanceState } from "../lib/lance";
import { getCurrentUser } from "../lib/auth";
import { listActiveCreditPackages } from "../lib/credit-packages";

const router: IRouter = Router();

router.get("/lance/credit-packages", async (_req, res): Promise<void> => {
  res.setHeader("Cache-Control", "public, max-age=30");
  const packages = await listActiveCreditPackages();
  res.json(GetCreditPackagesResponse.parse(packages));
});

router.get("/lance/state", async (req, res): Promise<void> => {
  res.setHeader("Cache-Control", "private, no-store");
  const user = await getCurrentUser(req);
  const state = await getLanceState(user);
  res.json(GetLanceStateResponse.parse(state));
});

router.post("/lance/actions", async (req, res): Promise<void> => {
  const parsed = PostLanceActionBody.safeParse(req.body);
  if (!parsed.success) {
    req.log.warn(
      { errors: parsed.error.message },
      "Invalid Lance do Pix action",
    );
    res.status(400).json(ApiErrorBody.parse({ error: "Confira os dados enviados." }));
    return;
  }

  if (
    parsed.data.action === "createPix" &&
    Object.keys(req.body).some((key) => key !== "action" && key !== "packageId")
  ) {
    res.status(400).json(
      ApiErrorBody.parse({
        error: "A compra deve informar somente o ID do pacote.",
      }),
    );
    return;
  }

  const user = await getCurrentUser(req);
  const response = await applyLanceAction(user, parsed.data);
  res.json(PostLanceActionResponse.parse(response));
});

export default router;
