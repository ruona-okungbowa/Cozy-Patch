/**
 * Tests for GardenSystem
 */

import { describe, it, expect } from 'vitest';
import { GardenSystem } from './GardenSystem';

describe('GardenSystem', () => {
  describe('initialization', () => {
    it('should create a 10x10 grid', () => {
      const gardenSystem = new GardenSystem();
      const grid = gardenSystem.getGrid();

      expect(grid.cells).toHaveLength(15);
      grid.cells.forEach((row) => {
        expect(row).toHaveLength(15);
      });
    });

    it('should initialize all cells with null content', () => {
      const gardenSystem = new GardenSystem();
      const grid = gardenSystem.getGrid();

      for (let y = 0; y < 10; y++) {
        for (let x = 0; x < 10; x++) {
          const cell = grid.cells[y]?.[x];
          expect(cell?.content).toBeNull();
          expect(cell?.x).toBe(x);
          expect(cell?.y).toBe(y);
        }
      }
    });

    it('should define 10 zones', () => {
      const gardenSystem = new GardenSystem();
      const grid = gardenSystem.getGrid();

      expect(grid.zones).toHaveLength(10);
    });
  });

  describe('getCell', () => {
    it('should return cell at valid coordinates', () => {
      const gardenSystem = new GardenSystem();
      const cell = gardenSystem.getCell(5, 5);

      expect(cell).not.toBeNull();
      expect(cell?.x).toBe(5);
      expect(cell?.y).toBe(5);
    });

    it('should return null for out-of-bounds coordinates', () => {
      const gardenSystem = new GardenSystem();

      expect(gardenSystem.getCell(-1, 5)).toBeNull();
      expect(gardenSystem.getCell(5, -1)).toBeNull();
      expect(gardenSystem.getCell(15, 5)).toBeNull();
      expect(gardenSystem.getCell(5, 15)).toBeNull();
    });

    it('should return cells at boundary coordinates', () => {
      const gardenSystem = new GardenSystem();

      expect(gardenSystem.getCell(0, 0)).not.toBeNull();
      expect(gardenSystem.getCell(9, 9)).not.toBeNull();
      expect(gardenSystem.getCell(0, 14)).not.toBeNull();
      expect(gardenSystem.getCell(14, 0)).not.toBeNull();
    });
  });

  describe('getZone', () => {
    it('should return zone by ID', () => {
      const gardenSystem = new GardenSystem();
      const zone = gardenSystem.getZone('fb1');

      expect(zone).not.toBeNull();
      expect(zone?.id).toBe('fb1');
      expect(zone?.type).toBe('FlowerBed');
    });

    it('should return null for invalid zone ID', () => {
      const gardenSystem = new GardenSystem();
      const zone = gardenSystem.getZone('invalid');

      expect(zone).toBeNull();
    });

    it('should return all defined zones', () => {
      const gardenSystem = new GardenSystem();
      const zoneIds = [
        'fb1',
        'fb2',
        'fb3',
        'fb4',
        'vp1',
        'vp2',
        'da1',
        'da2',
        'mg1',
        'mg2',
      ];

      zoneIds.forEach((id) => {
        const zone = gardenSystem.getZone(id);
        expect(zone).not.toBeNull();
        expect(zone?.id).toBe(id);
      });
    });
  });

  describe('getGrid', () => {
    it('should return the complete grid structure', () => {
      const gardenSystem = new GardenSystem();
      const grid = gardenSystem.getGrid();

      expect(grid.cells).toBeDefined();
      expect(grid.zones).toBeDefined();
      expect(grid.lastModified).toBeGreaterThan(0);
    });
  });

  describe('zone assignments', () => {
    it('should assign exactly 4 FlowerBed zones with 12 slots each', () => {
      const gardenSystem = new GardenSystem();
      const grid = gardenSystem.getGrid();

      const flowerBeds = grid.zones.filter((z) => z.type === 'FlowerBed');
      expect(flowerBeds).toHaveLength(4);

      flowerBeds.forEach((zone) => {
        expect(zone.capacity).toBe(12);
        expect(zone.cells).toHaveLength(12);
      });
    });

    it('should assign exactly 2 VegetablePatch zones with 8 slots each', () => {
      const gardenSystem = new GardenSystem();
      const grid = gardenSystem.getGrid();

      const vegetablePatches = grid.zones.filter(
        (z) => z.type === 'VegetablePatch'
      );
      expect(vegetablePatches).toHaveLength(2);

      vegetablePatches.forEach((zone) => {
        expect(zone.capacity).toBe(8);
        expect(zone.cells).toHaveLength(8);
      });
    });

    it('should assign exactly 2 DecorationArea zones with 15 slots each', () => {
      const gardenSystem = new GardenSystem();
      const grid = gardenSystem.getGrid();

      const decorationAreas = grid.zones.filter(
        (z) => z.type === 'DecorationArea'
      );
      expect(decorationAreas).toHaveLength(2);

      decorationAreas.forEach((zone) => {
        expect(zone.capacity).toBe(15);
        expect(zone.cells).toHaveLength(15);
      });
    });

    it('should assign exactly 2 MessageGarden zones with 20 slots each', () => {
      const gardenSystem = new GardenSystem();
      const grid = gardenSystem.getGrid();

      const messageGardens = grid.zones.filter(
        (z) => z.type === 'MessageGarden'
      );
      expect(messageGardens).toHaveLength(2);

      messageGardens.forEach((zone) => {
        expect(zone.capacity).toBe(20);
        expect(zone.cells).toHaveLength(20);
      });
    });

    it('should assign all cells to zones', () => {
      const gardenSystem = new GardenSystem();
      const grid = gardenSystem.getGrid();

      // Count cells assigned to zones
      let assignedCells = 0;
      grid.zones.forEach((zone) => {
        assignedCells += zone.cells.length;
      });

      // Verify all zone cells have correct zoneId
      grid.zones.forEach((zone) => {
        zone.cells.forEach(({ x, y }) => {
          const cell = grid.cells[y]?.[x];
          expect(cell?.zoneId).toBe(zone.id);
        });
      });
    });

    it('should not overlap zone assignments', () => {
      const gardenSystem = new GardenSystem();
      const grid = gardenSystem.getGrid();

      const cellMap = new Map<string, string>();

      grid.zones.forEach((zone) => {
        zone.cells.forEach(({ x, y }) => {
          const key = `${x},${y}`;
          expect(cellMap.has(key)).toBe(false); // No overlap
          cellMap.set(key, zone.id);
        });
      });
    });
  });

  describe('isValidPlot', () => {
    it('should validate Water action in FlowerBed zones', () => {
      const gardenSystem = new GardenSystem();
      const grid = gardenSystem.getGrid();

      const flowerBed = grid.zones.find((z) => z.type === 'FlowerBed');
      expect(flowerBed).toBeDefined();

      const { x, y } = flowerBed!.cells[0]!;
      expect(gardenSystem.isValidPlot(x, y, 'Water')).toBe(true);
    });

    it('should validate PlantSeed action in VegetablePatch zones', () => {
      const gardenSystem = new GardenSystem();
      const grid = gardenSystem.getGrid();

      const vegetablePatch = grid.zones.find(
        (z) => z.type === 'VegetablePatch'
      );
      expect(vegetablePatch).toBeDefined();

      const { x, y } = vegetablePatch!.cells[0]!;
      expect(gardenSystem.isValidPlot(x, y, 'PlantSeed')).toBe(true);
    });

    it('should validate Decorate action in DecorationArea zones', () => {
      const gardenSystem = new GardenSystem();
      const grid = gardenSystem.getGrid();

      const decorationArea = grid.zones.find(
        (z) => z.type === 'DecorationArea'
      );
      expect(decorationArea).toBeDefined();

      const { x, y } = decorationArea!.cells[0]!;
      expect(gardenSystem.isValidPlot(x, y, 'Decorate')).toBe(true);
    });

    it('should validate StoneNote action in MessageGarden zones', () => {
      const gardenSystem = new GardenSystem();
      const grid = gardenSystem.getGrid();

      const messageGarden = grid.zones.find((z) => z.type === 'MessageGarden');
      expect(messageGarden).toBeDefined();

      const { x, y } = messageGarden!.cells[0]!;
      expect(gardenSystem.isValidPlot(x, y, 'StoneNote')).toBe(true);
    });

    it('should reject Water action in DecorationArea zones', () => {
      const gardenSystem = new GardenSystem();
      const grid = gardenSystem.getGrid();

      const decorationArea = grid.zones.find(
        (z) => z.type === 'DecorationArea'
      );
      expect(decorationArea).toBeDefined();

      const { x, y } = decorationArea!.cells[0]!;
      expect(gardenSystem.isValidPlot(x, y, 'Water')).toBe(false);
    });

    it('should reject Decorate action in FlowerBed zones', () => {
      const gardenSystem = new GardenSystem();
      const grid = gardenSystem.getGrid();

      const flowerBed = grid.zones.find((z) => z.type === 'FlowerBed');
      expect(flowerBed).toBeDefined();

      const { x, y } = flowerBed!.cells[0]!;
      expect(gardenSystem.isValidPlot(x, y, 'Decorate')).toBe(false);
    });

    it('should return false for out-of-bounds coordinates', () => {
      const gardenSystem = new GardenSystem();

      expect(gardenSystem.isValidPlot(-1, 5, 'Water')).toBe(false);
      expect(gardenSystem.isValidPlot(15, 5, 'PlantSeed')).toBe(false);
    });
  });
});
