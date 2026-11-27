function renderData(seq,datas) {

var return_data = [];

console.log(datas);

var render_sites = function(sites) {
	var base_offset = 0;
	sites.forEach(function renderSite(site_dat) {
		// v2 msdata sites are {position, observed, inferred} objects (e.g.
		// NetOGlyc4.0 from the data API); v1 sites, and netoglyc.js's
		// NetOGlyc5 sites, are a position, optionally with a residue letter
		// ("S123"). Same per-item detection as msdata.packed.renderer.js.
		var position = (site_dat && typeof site_dat === 'object')
			? site_dat.position
			: parseInt((site_dat+"").replace(/[STY]/,''));
		return_data.push({ "aa" : position, "coalesce" : { "fill" : "#ffffB3", "stroke" : "#a6a635", "stroke_width" : 0.5 },  "type" : "marker" , "options" : { "content" : '#sugar_hexnac_base', "fill" : "#ffffB3", "stroke" : "#a6a635", "stroke_width" : 2, "text_fill" : "#f00", "border" : "none", "height": 8, "offset" : -3, "bare_element" : true }});
	});
};

render_sites(datas.sites);

return return_data;
}
