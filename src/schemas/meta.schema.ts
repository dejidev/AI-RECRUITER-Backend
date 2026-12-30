import { z } from "zod";

/*
 * The lists that job forms and search filters use: categories, locations and skill names.
 */

export const categoryBody = z
  .strictObject({
    id: z.string().meta({ description: "A slug, such as `software-development`. Jobs and search filters use it." }),
    name: z.string(),
  })
  .meta({ id: "Category" });

export const categoryListBody = z
  .strictObject({ data: z.array(categoryBody).meta({ description: "Every category by name, with Other last." }) })
  .meta({ id: "CategoryList" });

export const cityBody = z
  .strictObject({
    id: z.string().meta({ description: "Its state's id, a hyphen and a slug, such as `NG-LA-ikeja`." }),
    name: z.string(),
  })
  .meta({ id: "City" });

export const stateBody = z
  .strictObject({
    id: z.string().meta({ description: "The state's ISO 3166-2 code, such as `NG-LA` for Lagos or `NG-FC` for Abuja (FCT)." }),
    countryCode: z.string().meta({ description: "ISO 3166-1 alpha-2, such as `NG`." }),
    name: z.string(),
    cities: z.array(cityBody).meta({
      description: "Its capital and main towns, and for Lagos and Abuja their areas, by name.",
    }),
  })
  .meta({ id: "State" });

export const locationListBody = z
  .strictObject({ data: z.array(stateBody).meta({ description: "Every state by name, each with its cities." }) })
  .meta({ id: "LocationList" });

export const skillBody = z.strictObject({ name: z.string() }).meta({ id: "SkillSuggestion" });

export const skillListBody = z
  .strictObject({ data: z.array(skillBody).meta({ description: "Every suggestion by name." }) })
  .meta({ id: "SkillList" });
