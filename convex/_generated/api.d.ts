/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as agentCheckpoints from "../agentCheckpoints.js";
import type * as agentDelegations from "../agentDelegations.js";
import type * as agentMessages from "../agentMessages.js";
import type * as agentMissions from "../agentMissions.js";
import type * as artifacts from "../artifacts.js";
import type * as authNonce from "../authNonce.js";
import type * as bootstrap from "../bootstrap.js";
import type * as chatMemory from "../chatMemory.js";
import type * as chats from "../chats.js";
import type * as crons from "../crons.js";
import type * as data from "../data.js";
import type * as deletion from "../deletion.js";
import type * as deployments from "../deployments.js";
import type * as extensions from "../extensions.js";
import type * as founderGeneration from "../founderGeneration.js";
import type * as http from "../http.js";
import type * as inferenceUsage from "../inferenceUsage.js";
import type * as lib_activityIdempotency from "../lib/activityIdempotency.js";
import type * as lib_activityScope from "../lib/activityScope.js";
import type * as lib_agentAreas from "../lib/agentAreas.js";
import type * as lib_artifactScope from "../lib/artifactScope.js";
import type * as lib_authz from "../lib/authz.js";
import type * as lib_blueprint from "../lib/blueprint.js";
import type * as lib_chatScope from "../lib/chatScope.js";
import type * as lib_companyDisplayName from "../lib/companyDisplayName.js";
import type * as lib_data from "../lib/data.js";
import type * as lib_dataTypes from "../lib/dataTypes.js";
import type * as lib_extensionAccess from "../lib/extensionAccess.js";
import type * as lib_extensionAttribution from "../lib/extensionAttribution.js";
import type * as lib_extensionPolicy from "../lib/extensionPolicy.js";
import type * as lib_founderPrompts from "../lib/founderPrompts.js";
import type * as lib_harnessActivities from "../lib/harnessActivities.js";
import type * as lib_harnessContracts from "../lib/harnessContracts.js";
import type * as lib_missionBudget from "../lib/missionBudget.js";
import type * as lib_onboarding from "../lib/onboarding.js";
import type * as lib_researchProfiles from "../lib/researchProfiles.js";
import type * as lib_serverSecret from "../lib/serverSecret.js";
import type * as lib_venice from "../lib/venice.js";
import type * as lib_workspaceCleanup from "../lib/workspaceCleanup.js";
import type * as nativeAgents from "../nativeAgents.js";
import type * as organizations from "../organizations.js";
import type * as researchProfiles from "../researchProfiles.js";
import type * as serverAgentChats from "../serverAgentChats.js";
import type * as serverChatIgnition from "../serverChatIgnition.js";
import type * as serverChats from "../serverChats.js";
import type * as serverControlPlane from "../serverControlPlane.js";
import type * as serverDeployments from "../serverDeployments.js";
import type * as serverFounder from "../serverFounder.js";
import type * as serverIntentions from "../serverIntentions.js";
import type * as serverMetacognition from "../serverMetacognition.js";
import type * as serverOrchestration from "../serverOrchestration.js";
import type * as serverUsers from "../serverUsers.js";
import type * as sessions from "../sessions.js";
import type * as tasks from "../tasks.js";
import type * as testSwarmy from "../testSwarmy.js";
import type * as workspaceBlueprint from "../workspaceBlueprint.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  agentCheckpoints: typeof agentCheckpoints;
  agentDelegations: typeof agentDelegations;
  agentMessages: typeof agentMessages;
  agentMissions: typeof agentMissions;
  artifacts: typeof artifacts;
  authNonce: typeof authNonce;
  bootstrap: typeof bootstrap;
  chatMemory: typeof chatMemory;
  chats: typeof chats;
  crons: typeof crons;
  data: typeof data;
  deletion: typeof deletion;
  deployments: typeof deployments;
  extensions: typeof extensions;
  founderGeneration: typeof founderGeneration;
  http: typeof http;
  inferenceUsage: typeof inferenceUsage;
  "lib/activityIdempotency": typeof lib_activityIdempotency;
  "lib/activityScope": typeof lib_activityScope;
  "lib/agentAreas": typeof lib_agentAreas;
  "lib/artifactScope": typeof lib_artifactScope;
  "lib/authz": typeof lib_authz;
  "lib/blueprint": typeof lib_blueprint;
  "lib/chatScope": typeof lib_chatScope;
  "lib/companyDisplayName": typeof lib_companyDisplayName;
  "lib/data": typeof lib_data;
  "lib/dataTypes": typeof lib_dataTypes;
  "lib/extensionAccess": typeof lib_extensionAccess;
  "lib/extensionAttribution": typeof lib_extensionAttribution;
  "lib/extensionPolicy": typeof lib_extensionPolicy;
  "lib/founderPrompts": typeof lib_founderPrompts;
  "lib/harnessActivities": typeof lib_harnessActivities;
  "lib/harnessContracts": typeof lib_harnessContracts;
  "lib/missionBudget": typeof lib_missionBudget;
  "lib/onboarding": typeof lib_onboarding;
  "lib/researchProfiles": typeof lib_researchProfiles;
  "lib/serverSecret": typeof lib_serverSecret;
  "lib/venice": typeof lib_venice;
  "lib/workspaceCleanup": typeof lib_workspaceCleanup;
  nativeAgents: typeof nativeAgents;
  organizations: typeof organizations;
  researchProfiles: typeof researchProfiles;
  serverAgentChats: typeof serverAgentChats;
  serverChatIgnition: typeof serverChatIgnition;
  serverChats: typeof serverChats;
  serverControlPlane: typeof serverControlPlane;
  serverDeployments: typeof serverDeployments;
  serverFounder: typeof serverFounder;
  serverIntentions: typeof serverIntentions;
  serverMetacognition: typeof serverMetacognition;
  serverOrchestration: typeof serverOrchestration;
  serverUsers: typeof serverUsers;
  sessions: typeof sessions;
  tasks: typeof tasks;
  testSwarmy: typeof testSwarmy;
  workspaceBlueprint: typeof workspaceBlueprint;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
