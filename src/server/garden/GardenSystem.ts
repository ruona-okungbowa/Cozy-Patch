/**
 * GardenSystem - Manages the 10x10 garden grid and zone definitions
 *
 * Responsibilities:
 * - Initialize and maintain the garden grid structure
 * - Define and manage zones (FlowerBed, VegetablePatch, DecorationArea, MessageGarden)
 * - Provide query methods for grid, cells, and zones
 * - Validate plot coordinates and zone restrictions
 */

import type { GardenGrid, Cell, Zone, ActionType } from './types';
import { ZONES } from './types';

export class GardenSystem {
  private grid: GardenGrid;

  constructor() {
    this.grid = this.initializeGrid();
  }

  /**
   * Initialize a 10x10 grid with zone assignments
   */
  private initializeGrid(): GardenGrid {
    const cells: Cell[][] = [];

    // Create 10x10 grid
    for (let y = 0; y < 10; y++) {
      cells[y] = [];
      for (let x = 0; x < 10; x++) {
        cells[y]![x] = {
          x,
          y,
          zoneId: '', // Will be assigned based on zone layout
          content: null,
        };
      }
    }

    // Define zone layouts
    // Layout strategy: Divide the 15x15 grid into regions for each zone type
    // 4 FlowerBeds (12 slots each) = 48 cells
    // 2 VegetablePatches (8 slots each) = 16 cells
    // 2 DecorationAreas (15 slots each) = 30 cells
    // 2 MessageGardens (20 slots each) = 40 cells
    // Total: 134 cells (out of 225 available)

    const zones = ZONES.map((z) => ({
      ...z,
      cells: [] as { x: number; y: number }[],
    }));

    // FlowerBed 1 (fb1) - Top-left corner, 3x4 grid
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 4; x++) {
        cells[y]![x]!.zoneId = 'fb1';
        zones[0]!.cells.push({ x, y });
      }
    }

    // FlowerBed 2 (fb2) - Top-right corner, 3x4 grid
    for (let y = 0; y < 3; y++) {
      for (let x = 11; x < 15; x++) {
        cells[y]![x]!.zoneId = 'fb2';
        zones[1]!.cells.push({ x, y });
      }
    }

    // FlowerBed 3 (fb3) - Bottom-left corner, 3x4 grid
    for (let y = 12; y < 15; y++) {
      for (let x = 0; x < 4; x++) {
        cells[y]![x]!.zoneId = 'fb3';
        zones[2]!.cells.push({ x, y });
      }
    }

    // FlowerBed 4 (fb4) - Bottom-right corner, 3x4 grid
    for (let y = 12; y < 15; y++) {
      for (let x = 11; x < 15; x++) {
        cells[y]![x]!.zoneId = 'fb4';
        zones[3]!.cells.push({ x, y });
      }
    }

    // VegetablePatch 1 (vp1) - Left-middle, 2x4 grid
    for (let y = 4; y < 6; y++) {
      for (let x = 0; x < 4; x++) {
        cells[y]![x]!.zoneId = 'vp1';
        zones[4]!.cells.push({ x, y });
      }
    }

    // VegetablePatch 2 (vp2) - Right-middle, 2x4 grid
    for (let y = 4; y < 6; y++) {
      for (let x = 11; x < 15; x++) {
        cells[y]![x]!.zoneId = 'vp2';
        zones[5]!.cells.push({ x, y });
      }
    }

    // DecorationArea 1 (da1) - Top-center, 3x5 grid
    for (let y = 0; y < 3; y++) {
      for (let x = 5; x < 10; x++) {
        cells[y]![x]!.zoneId = 'da1';
        zones[6]!.cells.push({ x, y });
      }
    }

    // DecorationArea 2 (da2) - Bottom-center, 3x5 grid
    for (let y = 12; y < 15; y++) {
      for (let x = 5; x < 10; x++) {
        cells[y]![x]!.zoneId = 'da2';
        zones[7]!.cells.push({ x, y });
      }
    }

    // MessageGarden 1 (mg1) - Center-left, 4x5 grid
    for (let y = 6; y < 10; y++) {
      for (let x = 0; x < 5; x++) {
        cells[y]![x]!.zoneId = 'mg1';
        zones[8]!.cells.push({ x, y });
      }
    }

    // MessageGarden 2 (mg2) - Center-right, 4x5 grid
    for (let y = 6; y < 10; y++) {
      for (let x = 10; x < 15; x++) {
        cells[y]![x]!.zoneId = 'mg2';
        zones[9]!.cells.push({ x, y });
      }
    }

    return {
      cells,
      zones,
      lastModified: Date.now(),
    };
  }

  /**
   * Get the complete garden grid
   */
  getGrid(): GardenGrid {
    return this.grid;
  }

  /**
   * Get a specific cell by coordinates
   */
  getCell(x: number, y: number): Cell | null {
    if (x < 0 || x >= 10 || y < 0 || y >= 10) {
      return null;
    }
    return this.grid.cells[y]?.[x] ?? null;
  }

  /**
   * Get a zone by ID
   */
  getZone(zoneId: string): Zone | null {
    return this.grid.zones.find((z) => z.id === zoneId) || null;
  }

  /**
   * Check if a plot is valid for a specific action type
   */
  isValidPlot(x: number, y: number, actionType: ActionType): boolean {
    const cell = this.getCell(x, y);
    if (!cell) {
      return false;
    }

    const zone = this.getZone(cell.zoneId);
    if (!zone) {
      return false;
    }

    // Validate action type against zone type
    switch (actionType) {
      case 'Water':
      case 'PlantSeed':
      case 'Prune':
        return zone.type === 'FlowerBed' || zone.type === 'VegetablePatch';

      case 'Decorate':
        return zone.type === 'DecorationArea';

      case 'StoneNote':
        return zone.type === 'MessageGarden';

      default:
        return false;
    }
  }

  /**
   * Update the grid (used when loading from state)
   */
  setGrid(grid: GardenGrid): void {
    this.grid = grid;
  }
}
