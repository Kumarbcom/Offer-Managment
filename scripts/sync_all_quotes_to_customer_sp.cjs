const { createClient } = require('@supabase/supabase-js');
const supabase = createClient('https://jzdpbaornpkrgwwelvqa.supabase.co', 'sb_publishable_GeFTcwQrbVoqOz0huLdOaA_aghUoxzn');

async function syncAllQuotesToCustomerMaster(apply = false) {
    console.log('Fetching all customers...');
    const custMap = new Map();
    let from = 0;
    while (true) {
        const { data, error } = await supabase.from('customers').select('id, name, sales_person_id').range(from, from + 999);
        if (error) throw error;
        if (!data || data.length === 0) break;
        data.forEach(c => custMap.set(c.id, c));
        if (data.length < 1000) break;
        from += 1000;
    }
    console.log(`Loaded ${custMap.size} customers.`);

    console.log('Fetching all quotations...');
    const quotes = [];
    from = 0;
    while (true) {
        const { data, error } = await supabase.from('quotations').select('id, customer_id, sales_person_id').range(from, from + 999);
        if (error) throw error;
        if (!data || data.length === 0) break;
        quotes.push(...data);
        if (data.length < 1000) break;
        from += 1000;
    }
    console.log(`Loaded ${quotes.length} quotations.`);

    const spNames = { 1: 'N Vinay Kumar', 2: 'Office', 3: 'Giridhar', 4: 'Veeresh', 5: 'Need to update' };
    const toUpdate = [];
    const transitionCounts = {};
    let mgCount = 0;

    for (const q of quotes) {
        if (!q.customer_id) continue;
        const cust = custMap.get(q.customer_id);
        if (!cust || !cust.sales_person_id) continue;

        if (q.sales_person_id !== cust.sales_person_id) {
            toUpdate.push({
                id: q.id,
                customerId: q.customer_id,
                oldSp: q.sales_person_id,
                newSp: cust.sales_person_id
            });
            const key = `${spNames[q.sales_person_id] || q.sales_person_id} -> ${spNames[cust.sales_person_id] || cust.sales_person_id}`;
            transitionCounts[key] = (transitionCounts[key] || 0) + 1;
            if (q.customer_id === 923) mgCount++;
        }
    }

    console.log(`\nTotal quotations needing update: ${toUpdate.length} / ${quotes.length}`);
    console.log(`Customer #923 (The Multi Great's) mismatched quotes: ${mgCount}`);
    console.log('\nTransitions:', transitionCounts);

    if (!apply || toUpdate.length === 0) {
        console.log('\nDry run complete (no writes made).');
        return;
    }

    console.log(`\nUpdating ${toUpdate.length} quotations in Supabase...`);
    const nowIso = new Date().toISOString();
    const BATCH_SIZE = 100;
    let updated = 0;
    let errors = 0;

    for (let i = 0; i < toUpdate.length; i += BATCH_SIZE) {
        const batch = toUpdate.slice(i, i + BATCH_SIZE);
        const results = await Promise.all(
            batch.map(u =>
                supabase
                    .from('quotations')
                    .update({ sales_person_id: u.newSp, updated_at: nowIso })
                    .eq('id', u.id)
            )
        );
        const batchErrors = results.filter(r => r.error);
        errors += batchErrors.length;
        updated += batch.length - batchErrors.length;
        if ((i / BATCH_SIZE) % 5 === 0 || i + BATCH_SIZE >= toUpdate.length) {
            console.log(`Progress: ${Math.min(i + BATCH_SIZE, toUpdate.length)} / ${toUpdate.length} (errors: ${errors})`);
        }
    }

    console.log(`\nDone! Updated: ${updated}, Errors: ${errors}`);
}

const apply = process.argv.includes('--apply');
syncAllQuotesToCustomerMaster(apply).catch(err => {
    console.error('Fatal error:', err);
    process.exit(1);
});
