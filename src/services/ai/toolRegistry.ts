/**
 * LEONIE – Phase 4.7-D1: Tool Registry
 *
 * Central registry for tool definitions. Manages registration, lookup, listing,
 * and duplicate prevention with deterministic behavior and zero side effects.
 */

import type { ToolDefinition } from './toolTypes';

export class ToolRegistry {
  private static tools = new Map<string, ToolDefinition>();

  /**
   * Registers a tool definition. Throws an error if the tool name is already registered
   * or if the definition is invalid.
   */
  public static register(def: ToolDefinition): void {
    if (!def || typeof def.name !== 'string' || !def.name.trim()) {
      throw new Error('ToolDefinition must have a valid non-empty name.');
    }
    const cleanName = def.name.trim();
    if (ToolRegistry.tools.has(cleanName)) {
      throw new Error(`Tool with name "${cleanName}" is already registered.`);
    }
    if (typeof def.execute !== 'function') {
      throw new Error(`Tool "${cleanName}" must provide an execute function.`);
    }
    ToolRegistry.tools.set(cleanName, {
      ...def,
      name: cleanName,
    });
  }

  /**
   * Retrieves a registered tool definition by name.
   */
  public static get(name: string): ToolDefinition | undefined {
    if (!name || typeof name !== 'string') return undefined;
    return ToolRegistry.tools.get(name.trim());
  }

  /**
   * Returns whether a tool is registered.
   */
  public static has(name: string): boolean {
    if (!name || typeof name !== 'string') return false;
    return ToolRegistry.tools.has(name.trim());
  }

  /**
   * Returns a list of all registered tool definitions.
   */
  public static list(): ToolDefinition[] {
    return Array.from(ToolRegistry.tools.values());
  }

  /**
   * Clears all registered tools (intended for test isolation).
   */
  public static clear(): void {
    ToolRegistry.tools.clear();
  }
}
