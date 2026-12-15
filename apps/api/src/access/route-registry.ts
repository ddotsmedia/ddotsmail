import { Inject, Injectable, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import { ACCESS_KEY, type AccessRule } from './access.js';

export type RouteInfo = {
  method: keyof typeof RequestMethod;
  /** Express-style path with :params, e.g. /v1/orgs/:orgId/projects. */
  path: string;
  handler: string;
  controller: string;
  rule: AccessRule | undefined;
};

const join = (...parts: string[]) =>
  '/' +
  parts
    .map((p) => p.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');

/** Routes declared on one controller class (no DI needed: reads decorator metadata only). */
export function scanController(ctor: abstract new (...a: never[]) => object): RouteInfo[] {
  const out: RouteInfo[] = [];
  const base = (Reflect.getMetadata(PATH_METADATA, ctor) as string | string[] | undefined) ?? '';
  const basePath = Array.isArray(base) ? (base[0] ?? '') : base;
  const classRule = Reflect.getMetadata(ACCESS_KEY, ctor) as AccessRule | undefined;
  for (const name of Object.getOwnPropertyNames(ctor.prototype)) {
    if (name === 'constructor') continue;
    // Read the descriptor so accessors (getters) on the controller are never invoked.
    const fn = Object.getOwnPropertyDescriptor(ctor.prototype, name)?.value as unknown;
    if (typeof fn !== 'function') continue;
    const method = Reflect.getMetadata(METHOD_METADATA, fn) as RequestMethod | undefined;
    if (method === undefined) continue;
    const sub = (Reflect.getMetadata(PATH_METADATA, fn) as string | string[] | undefined) ?? '';
    const subPath = Array.isArray(sub) ? (sub[0] ?? '') : sub;
    out.push({
      method: RequestMethod[method] as keyof typeof RequestMethod,
      path: join(basePath, subPath),
      handler: name,
      controller: ctor.name,
      rule: (Reflect.getMetadata(ACCESS_KEY, fn) as AccessRule | undefined) ?? classRule,
    });
  }
  return out;
}

/** Enumerates every HTTP route and its access rule from Nest metadata (used by guard-coverage and isolation tests). */
@Injectable()
export class RouteRegistry {
  constructor(@Inject(ModulesContainer) private readonly modules: ModulesContainer) {}

  list(): RouteInfo[] {
    const out: RouteInfo[] = [];
    for (const mod of this.modules.values()) {
      for (const wrapper of mod.controllers.values()) {
        const ctor = wrapper.metatype as (new (...a: never[]) => object) | null;
        if (!ctor) continue;
        out.push(...scanController(ctor));
      }
    }
    return out;
  }
}
