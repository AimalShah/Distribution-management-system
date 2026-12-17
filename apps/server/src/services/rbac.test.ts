import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createRoleSchema,
  updateRolePermissionsSchema,
  updateRoleSchema,
} from "@dms/shared";
import {
  assignMemberRole,
  createRole,
  updateRole,
  updateRolePermissions,
} from "./rbac";

const { memberModel, roleModel, rolePermissionModel, dbStub } = vi.hoisted(() => {
  const member = {
    findFirst: vi.fn(),
    update: vi.fn(),
    count: vi.fn(),
  };

  const role = {
    findFirst: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  };

  const rolePermission = {
    deleteMany: vi.fn(),
    createMany: vi.fn(),
  };

  const $transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({ member, role, rolePermission })
  );

  return {
    memberModel: member,
    roleModel: role,
    rolePermissionModel: rolePermission,
    dbStub: { $transaction, member, role, rolePermission },
  };
});

vi.mock("@dms/db", () => ({ default: dbStub, prisma: dbStub }));

const ORG = "org_1";

const CALLER = "user_caller";

beforeEach(() => {
  vi.clearAllMocks();
  roleModel.findFirst.mockResolvedValue(null);
  roleModel.create.mockImplementation(async ({ data }) => ({
    id: "role_new",
    ...data,
    permissions: data.permissions?.create ?? [],
  }));
  roleModel.update.mockImplementation(async ({ data }) => ({
    id: "role_1",
    ...data,
    permissions: [],
  }));
  roleModel.findUniqueOrThrow.mockResolvedValue({
    id: "role_1",
    name: "Custom",
    permissions: [],
  });
  memberModel.update.mockResolvedValue({ id: "mem_target", roleId: "role_1" });
});

describe("RBAC permission schema validation", () => {
  it("rejects wildcard resource or action in create/update schemas", () => {
    const wildcards = [
      { resource: "*", action: "*" },
      { resource: "*", action: "view" },
      { resource: "sales", action: "*" },
    ];

    for (const perm of wildcards) {
      expect(
        createRoleSchema.safeParse({ name: "Bad", permissions: [perm] }).success
      ).toBe(false);
      expect(
        updateRoleSchema.safeParse({ permissions: [perm] }).success
      ).toBe(false);
      expect(
        updateRolePermissionsSchema.safeParse({ permissions: [perm] }).success
      ).toBe(false);
    }
  });

  it("rejects unknown resources and invalid actions for valid resources", () => {
    expect(
      createRoleSchema.safeParse({
        name: "Bad",
        permissions: [{ resource: "unknown_resource", action: "view" }],
      }).success
    ).toBe(false);

    expect(
      createRoleSchema.safeParse({
        name: "Bad",
        permissions: [{ resource: "products", action: "override_credit_limit" }],
      }).success
    ).toBe(false);
  });

  it("accepts valid permissions from PERMISSION_STATEMENT", () => {
    const parsed = createRoleSchema.safeParse({
      name: "Sales Clerk",
      permissions: [
        { resource: "sales", action: "view" },
        { resource: "sales", action: "create" },
        { resource: "customers", action: "view" },
      ],
    });

    expect(parsed.success).toBe(true);
  });
});

describe("RBAC privilege escalation prevention", () => {
  it("prevents creating a role with permissions the caller does not hold", async () => {
    memberModel.findFirst.mockResolvedValue({
      id: "mem_caller",
      userId: CALLER,
      organizationId: ORG,
      role: "member",
      customRole: {
        permissions: [
          { resource: "users", action: "create" },
          { resource: "sales", action: "view" },
        ],
      },
    });

    await expect(
      createRole(
        ORG,
        {
          name: "Escalated",
          permissions: [{ resource: "settings", action: "update" }],
        },
        CALLER
      )
    ).rejects.toMatchObject({
      status: 403,
      code: "PRIVILEGE_ESCALATION_DENIED",
    });

    expect(roleModel.create).not.toHaveBeenCalled();
  });

  it("allows creating a role with a subset of permissions the caller holds", async () => {
    memberModel.findFirst.mockResolvedValue({
      id: "mem_caller",
      userId: CALLER,
      organizationId: ORG,
      role: "member",
      customRole: {
        permissions: [
          { resource: "users", action: "create" },
          { resource: "sales", action: "view" },
        ],
      },
    });

    const created = await createRole(
      ORG,
      {
        name: "Viewer",
        permissions: [{ resource: "sales", action: "view" }],
      },
      CALLER
    );

    expect(created.name).toBe("Viewer");
    expect(roleModel.create).toHaveBeenCalledTimes(1);
  });

  it("prevents updating a role to grant permissions the caller does not hold", async () => {
    roleModel.findFirst.mockResolvedValue({
      id: "role_1",
      name: "Custom",
      isSystem: false,
      permissions: [],
    });
    memberModel.findFirst.mockResolvedValue({
      id: "mem_caller",
      userId: CALLER,
      organizationId: ORG,
      role: "member",
      customRole: {
        permissions: [{ resource: "users", action: "update" }],
      },
    });

    await expect(
      updateRole(
        "role_1",
        ORG,
        { permissions: [{ resource: "sales", action: "override_credit_limit" }] },
        CALLER
      )
    ).rejects.toMatchObject({
      status: 403,
      code: "PRIVILEGE_ESCALATION_DENIED",
    });

    await expect(
      updateRolePermissions(
        "role_1",
        ORG,
        { permissions: [{ resource: "sales", action: "override_credit_limit" }] },
        CALLER
      )
    ).rejects.toMatchObject({
      status: 403,
      code: "PRIVILEGE_ESCALATION_DENIED",
    });

    expect(rolePermissionModel.createMany).not.toHaveBeenCalled();
  });

  it("prevents assigning a role that carries permissions the caller does not hold", async () => {
    memberModel.findFirst
      .mockResolvedValueOnce({ id: "mem_target", organizationId: ORG })
      .mockResolvedValueOnce({
        id: "mem_caller",
        userId: CALLER,
        organizationId: ORG,
        role: "member",
        customRole: {
          permissions: [{ resource: "users", action: "update" }],
        },
      });
    roleModel.findFirst.mockResolvedValue({
      id: "role_admin",
      name: "Admin",
      permissions: [{ resource: "settings", action: "update" }],
    });

    await expect(
      assignMemberRole("mem_target", "role_admin", ORG, CALLER)
    ).rejects.toMatchObject({
      status: 403,
      code: "PRIVILEGE_ESCALATION_DENIED",
    });

    expect(memberModel.update).not.toHaveBeenCalled();
  });

  it("allows an owner to grant any valid permission", async () => {
    memberModel.findFirst.mockResolvedValue({
      id: "mem_owner",
      userId: CALLER,
      organizationId: ORG,
      role: "owner",
      customRole: null,
    });

    const created = await createRole(
      ORG,
      {
        name: "Senior Sales",
        permissions: [{ resource: "sales", action: "override_credit_limit" }],
      },
      CALLER
    );

    expect(created.name).toBe("Senior Sales");
  });
});
