/**
 * PlantSystem - Manages plant growth stages and types
 */

import { Plant, PlantType, GrowthStage, PLANT_COLORS } from './types.js';

/**
 * Growth stage progression order
 */
const GROWTH_STAGES: GrowthStage[] = [
  'Seed',
  'Seedling',
  'Growing',
  'Blooming',
  'Mature',
];

/**
 * PlantSystem class handles plant creation, growth advancement, and color assignment
 */
export class PlantSystem {
  /**
   * Creates a new plant at the Seed stage
   * @param type - The type of plant to create
   * @param plantedBy - Reddit username of the player planting the seed
   * @returns A new Plant object initialized at Seed stage
   */
  createPlant(type: PlantType, plantedBy: string): Plant {
    const now = Date.now();
    return {
      type,
      stage: 'Seed',
      plantedBy,
      plantedAt: now,
      lastWatered: now,
    };
  }

  /**
   * Advances a plant's growth stage by one level
   * @param plant - The plant to advance
   * @returns A new Plant object with advanced growth stage, or the same plant if already Mature
   */
  advanceGrowth(plant: Plant): Plant {
    if (!this.canAdvance(plant)) {
      // Return plant unchanged if already at Mature stage
      return plant;
    }

    const currentIndex = GROWTH_STAGES.indexOf(plant.stage);
    const nextStage = GROWTH_STAGES[currentIndex + 1] as GrowthStage;

    const advancedPlant: Plant = {
      ...plant,
      stage: nextStage,
      lastWatered: Date.now(),
    };

    // Assign color when reaching Blooming or Mature stage
    if (nextStage === 'Blooming' || nextStage === 'Mature') {
      const color = this.getColor(advancedPlant);
      if (color !== null) {
        advancedPlant.color = color;
      }
    }

    return advancedPlant;
  }

  /**
   * Checks if a plant can advance to the next growth stage
   * @param plant - The plant to check
   * @returns true if the plant can advance, false if already at Mature stage
   */
  canAdvance(plant: Plant): boolean {
    return plant.stage !== 'Mature';
  }

  /**
   * Gets the color for a plant based on its type
   * @param plant - The plant to get the color for
   * @returns The color hex code for the plant type
   */
  getColor(plant: Plant): string | null {
    if (plant.stage === 'Blooming' || plant.stage === 'Mature') {
      return PLANT_COLORS[plant.type];
    }
    // Return the color mapping for the plant type regardless of stage
    // This allows querying what color a plant will have
    return PLANT_COLORS[plant.type];
  }
}
