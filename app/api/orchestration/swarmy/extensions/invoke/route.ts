import { NextResponse } from 'next/server';
import { errorResponse, guardRequest } from '@/src/lib/swarmyServer';
import { invokeExtensionCapability } from '@/src/lib/swarmyExtensions';

export async function POST(req: Request) {
  const denied = guardRequest(req, 'extensions-invoke', 60);
  if (denied) return denied;

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const agentKey = typeof body.agentKey === 'string' ? body.agentKey.trim() : '';
    const extensionId = typeof body.extensionId === 'string' ? body.extensionId.trim() : '';
    const toolId = typeof body.toolId === 'string' ? body.toolId.trim() : '';
    const runId =
      typeof body.runId === 'string' && body.runId.trim()
        ? body.runId.trim()
        : `run_ext_${Date.now().toString(36)}`;
    const args =
      body.args && typeof body.args === 'object' && !Array.isArray(body.args)
        ? (body.args as Record<string, unknown>)
        : {};

    const outcome = await invokeExtensionCapability({
      agentKey,
      runId,
      requestId: typeof body.requestId === 'string' ? body.requestId : undefined,
      extensionId,
      toolId,
      args,
      humanApproved: body.humanApproved === true,
    });

    if (!outcome.ok) {
      const status =
        outcome.error.code === 'WORKSPACE_MISMATCH' ||
        outcome.error.code === 'EXTENSION_DISABLED' ||
        outcome.error.code === 'TOOL_NOT_ALLOWED' ||
        outcome.error.code === 'APPROVAL_REQUIRED'
          ? 403
          : 400;
      return NextResponse.json(outcome, { status });
    }

    return NextResponse.json(outcome);
  } catch (err) {
    return errorResponse(err, 'EXTENSION_INVOKE_FAILED');
  }
}