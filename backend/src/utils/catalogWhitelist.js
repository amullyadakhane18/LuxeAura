/**
 * Mass assignment protection and input validation helpers
 * for Product and Category create/update endpoints.
 */

const CATEGORY_SLUGS = [
    'earrings',
    'necklaces',
    'rings',
    'bracelets',
    'bangles',
    'pendants'
];

const MATERIAL_CATEGORIES = ['gold', 'silver', 'diamond'];

const LAYOUT_VARIANTS = [
    'featured-wide',
    'tall-editorial',
    'compact-offset',
    'panoramic'
];

const PRODUCT_BADGES = [
    'New Arrival',
    'Bestseller',
    'Pièce Unique',
    'Limited Edition'
];

const PRODUCT_AVAILABILITY = [
    'In Stock',
    'Available in Salon',
    'Made to Order'
];

const PRODUCT_STRING_FIELDS = [
    { key: 'id', requiredOnCreate: false, nonEmpty: true, trim: true },
    { key: 'title', requiredOnCreate: true, nonEmpty: true, trim: true },
    { key: 'category', requiredOnCreate: true, nonEmpty: true, trim: true },
    { key: 'categorySlug', enumValues: CATEGORY_SLUGS, trim: true, lowercase: true },
    { key: 'materialCategory', enumValues: MATERIAL_CATEGORIES, trim: true, lowercase: true },
    { key: 'subCategory', trim: true },
    { key: 'material', trim: true },
    { key: 'gemstone', trim: true },
    { key: 'karat', trim: true },
    { key: 'image', requiredOnCreate: true, nonEmpty: true, trim: true },
    { key: 'secondaryImage', trim: true },
    { key: 'description', requiredOnCreate: true, nonEmpty: true, trim: true },
    { key: 'longDescription', trim: true },
    { key: 'editorialTag', trim: true },
    { key: 'layoutVariant', enumValues: LAYOUT_VARIANTS, trim: true },
    { key: 'badge', enumValues: PRODUCT_BADGES, trim: true },
    { key: 'availability', enumValues: PRODUCT_AVAILABILITY, trim: true }
];

const PRODUCT_STRING_ARRAY_FIELDS = [
    'gallery',
    'availableSizes',
    'careInstructions',
    'relatedProductIds'
];

const PRODUCT_BOOLEAN_FIELDS = ['isEditorial', 'isEditorialChoice', 'isActive'];
const PRODUCT_SPEC_KEYS = new Set(['label', 'value']);

const PRODUCT_ALLOWED_FIELDS = new Set([
    ...PRODUCT_STRING_FIELDS.map((f) => f.key),
    ...PRODUCT_STRING_ARRAY_FIELDS,
    ...PRODUCT_BOOLEAN_FIELDS,
    'priceINR',
    'stockQuantity',
    'specifications'
]);

const CATEGORY_HERO_KEYS = new Set([
    'title',
    'subtitle',
    'kicker',
    'description',
    'image',
    'badgeText',
    'curationLabel'
]);

const CATEGORY_SHORTCUT_KEYS = new Set([
    'id',
    'name',
    'filterType',
    'image',
    'tagline'
]);

const CATEGORY_EDITORIAL_KEYS = new Set([
    'title',
    'subtitle',
    'description',
    'quote',
    'image',
    'badge'
]);

const CATEGORY_ALLOWED_FIELDS = new Set([
    'name',
    'slug',
    'hero',
    'shortcuts',
    'editorialSection',
    'isActive'
]);

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function findDisallowedKeys(obj, allowedSet) {
    return Object.keys(obj).filter((key) => !allowedSet.has(key));
}

function validateStringField(value, fieldName, options = {}) {
    if (typeof value !== 'string') {
        return { error: `Field "${fieldName}" must be a string` };
    }

    let normalized = options.trim ? value.trim() : value;
    if (options.lowercase) {
        normalized = normalized.toLowerCase();
    }

    if (options.nonEmpty && normalized.length === 0) {
        return { error: `Field "${fieldName}" cannot be empty` };
    }

    if (options.enumValues && !options.enumValues.includes(normalized)) {
        return {
            error: `Field "${fieldName}" must be one of: ${options.enumValues.join(', ')}`
        };
    }

    return { value: normalized };
}

function validateStringArray(value, fieldName) {
    if (!Array.isArray(value)) {
        return { error: `Field "${fieldName}" must be an array of strings` };
    }

    const sanitized = [];
    for (let i = 0; i < value.length; i++) {
        if (typeof value[i] !== 'string') {
            return { error: `Field "${fieldName}[${i}]" must be a string` };
        }
        sanitized.push(value[i].trim());
    }

    return { value: sanitized };
}

function validateNestedStringObject(value, fieldName, allowedKeys) {
    if (!isPlainObject(value)) {
        return { error: `Field "${fieldName}" must be an object` };
    }

    const disallowed = findDisallowedKeys(value, allowedKeys);
    if (disallowed.length > 0) {
        return {
            error: `Invalid or protected field(s) in "${fieldName}": ${disallowed.join(', ')}`
        };
    }

    const sanitized = {};
    for (const key of Object.keys(value)) {
        if (value[key] === undefined) continue;
        if (typeof value[key] !== 'string') {
            return { error: `Field "${fieldName}.${key}" must be a string` };
        }
        sanitized[key] = value[key].trim();
    }

    return { value: sanitized };
}

function parseBooleanInput(value, fieldName) {
    if (typeof value === 'boolean') {
        return { value };
    }
    if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase();
        if (normalized === 'true') {
            return { value: true };
        }
        if (normalized === 'false') {
            return { value: false };
        }
    }
    return { error: `Field "${fieldName}" must be a boolean` };
}

function parseNumberInput(value, isMultipart = false) {
    if (typeof value === 'number') {
        return value;
    }
    if (isMultipart && typeof value === 'string' && value.trim() !== '') {
        return Number(value);
    }
    return Number.NaN;
}

function parseArrayInput(value, isMultipart = false) {
    if (!isMultipart || typeof value !== 'string') {
        return value;
    }
    const trimmed = value.trim();
    if (!trimmed) {
        return [];
    }
    if (trimmed.startsWith('[')) {
        try {
            return JSON.parse(trimmed);
        } catch {
            return value;
        }
    }
    return trimmed.split(',').map((item) => item.trim()).filter(Boolean);
}

/**
 * Validates and whitelists req.body for Product create and update operations.
 * Returns { data } on success or { error } on validation/mass-assignment failure.
 */
function sanitizeProductPayload(body, { isUpdate = false, routeProductId = null, isMultipart = false } = {}) {
    if (!isPlainObject(body)) {
        return { error: 'Request body must be a JSON object' };
    }

    const disallowed = findDisallowedKeys(body, PRODUCT_ALLOWED_FIELDS);
    if (disallowed.length > 0) {
        return {
            error: `Invalid or protected field(s) in request: ${disallowed.join(', ')}`
        };
    }

    if (isUpdate && body.id !== undefined) {
        if (typeof body.id !== 'string' || body.id.trim() !== routeProductId) {
            return { error: 'Invalid or protected field(s) in request: id' };
        }
    }

    const data = {};

    for (const field of PRODUCT_STRING_FIELDS) {
        if (isUpdate && field.key === 'id') continue;

        const raw = body[field.key];
        if (
            !isUpdate &&
            field.key === 'id' &&
            (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === ''))
        ) {
            continue;
        }
        if (raw === undefined) {
            if (!isUpdate && field.requiredOnCreate) {
                return { error: `Field "${field.key}" is required` };
            }
            continue;
        }

        const result = validateStringField(raw, field.key, {
            nonEmpty: field.nonEmpty || (isUpdate && field.requiredOnCreate),
            trim: field.trim,
            lowercase: field.lowercase,
            enumValues: field.enumValues
        });
        if (result.error) return { error: result.error };
        data[field.key] = result.value;
    }

    if (body.priceINR !== undefined) {
        const parsedPrice = parseNumberInput(body.priceINR, isMultipart);
        if (typeof parsedPrice !== 'number' || !Number.isFinite(parsedPrice) || parsedPrice < 0) {
            return { error: 'Field "priceINR" must be a valid non-negative number' };
        }
        data.priceINR = parsedPrice;
    } else if (!isUpdate) {
        return { error: 'Field "priceINR" is required' };
    }

    if (body.stockQuantity !== undefined && body.stockQuantity !== null && !(isMultipart && body.stockQuantity === '')) {
        const parsedStock = parseNumberInput(body.stockQuantity, isMultipart);
        if (
            typeof parsedStock !== 'number' ||
            !Number.isInteger(parsedStock) ||
            parsedStock < 0
        ) {
            return { error: 'Field "stockQuantity" must be a non-negative integer' };
        }
        data.stockQuantity = parsedStock;
        data.inventoryConfigured = true;
        data.inventoryUpdatedAt = new Date();
    }

    for (const fieldName of PRODUCT_STRING_ARRAY_FIELDS) {
        if (body[fieldName] === undefined) continue;
        const parsedArray = parseArrayInput(body[fieldName], isMultipart);
        const result = validateStringArray(parsedArray, fieldName);
        if (result.error) return { error: result.error };
        data[fieldName] = result.value;
    }

    for (const fieldName of PRODUCT_BOOLEAN_FIELDS) {
        if (body[fieldName] === undefined) continue;
        const parsedBool = parseBooleanInput(body[fieldName], fieldName);
        if (parsedBool.error) {
            return { error: parsedBool.error };
        }
        data[fieldName] = parsedBool.value;
    }

    if (data.isEditorial !== undefined && data.isEditorialChoice === undefined) {
        data.isEditorialChoice = data.isEditorial;
    } else if (data.isEditorialChoice !== undefined && data.isEditorial === undefined) {
        data.isEditorial = data.isEditorialChoice;
    }

    if (body.specifications !== undefined) {
        let rawSpecs = body.specifications;
        if (isMultipart && typeof rawSpecs === 'string') {
            try {
                rawSpecs = rawSpecs.trim() ? JSON.parse(rawSpecs) : [];
            } catch {
                return { error: 'Field "specifications" must be an array' };
            }
        }
        if (!Array.isArray(rawSpecs)) {
            return { error: 'Field "specifications" must be an array' };
        }

        const sanitizedSpecs = [];
        for (let i = 0; i < rawSpecs.length; i++) {
            const result = validateNestedStringObject(
                rawSpecs[i],
                `specifications[${i}]`,
                PRODUCT_SPEC_KEYS
            );
            if (result.error) return { error: result.error };
            sanitizedSpecs.push(result.value);
        }
        data.specifications = sanitizedSpecs;
    }

    if (isUpdate && Object.keys(data).length === 0) {
        return { error: 'No valid fields provided for update' };
    }

    return { data };
}

/**
 * Validates and whitelists req.body for Category create and update operations.
 * Returns { data } on success or { error } on validation/mass-assignment failure.
 */
function sanitizeCategoryPayload(body, { isUpdate = false } = {}) {
    if (!isPlainObject(body)) {
        return { error: 'Request body must be a JSON object' };
    }

    const disallowed = findDisallowedKeys(body, CATEGORY_ALLOWED_FIELDS);
    if (disallowed.length > 0) {
        return {
            error: `Invalid or protected field(s) in request: ${disallowed.join(', ')}`
        };
    }

    const data = {};

    if (body.name !== undefined) {
        const result = validateStringField(body.name, 'name', { nonEmpty: true, trim: true });
        if (result.error) return { error: result.error };
        data.name = result.value;
    } else if (!isUpdate) {
        return { error: 'Field "name" is required' };
    }

    if (body.slug !== undefined) {
        const result = validateStringField(body.slug, 'slug', {
            nonEmpty: true,
            trim: true,
            lowercase: true,
            enumValues: CATEGORY_SLUGS
        });
        if (result.error) return { error: result.error };
        data.slug = result.value;
    } else if (!isUpdate) {
        return { error: 'Field "slug" is required' };
    }

    if (body.hero !== undefined) {
        const result = validateNestedStringObject(body.hero, 'hero', CATEGORY_HERO_KEYS);
        if (result.error) return { error: result.error };
        data.hero = result.value;
    }

    if (body.editorialSection !== undefined) {
        const result = validateNestedStringObject(
            body.editorialSection,
            'editorialSection',
            CATEGORY_EDITORIAL_KEYS
        );
        if (result.error) return { error: result.error };
        data.editorialSection = result.value;
    }

    if (body.shortcuts !== undefined) {
        if (!Array.isArray(body.shortcuts)) {
            return { error: 'Field "shortcuts" must be an array' };
        }

        const sanitizedShortcuts = [];
        for (let i = 0; i < body.shortcuts.length; i++) {
            const result = validateNestedStringObject(
                body.shortcuts[i],
                `shortcuts[${i}]`,
                CATEGORY_SHORTCUT_KEYS
            );
            if (result.error) return { error: result.error };
            sanitizedShortcuts.push(result.value);
        }
        data.shortcuts = sanitizedShortcuts;
    }

    if (body.isActive !== undefined) {
        if (typeof body.isActive !== 'boolean') {
            return { error: 'Field "isActive" must be a boolean' };
        }
        data.isActive = body.isActive;
    }

    if (isUpdate && Object.keys(data).length === 0) {
        return { error: 'No valid fields provided for update' };
    }

    return { data };
}

module.exports = {
    sanitizeProductPayload,
    sanitizeCategoryPayload
};
