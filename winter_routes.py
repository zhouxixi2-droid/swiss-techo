"""Compile three user-facing winter route families into fully priced shareable variants."""
import copy
import json
from pathlib import Path


def compile_winter_routes(cfg, data_dir):
    source = json.loads((Path(data_dir) / 'winter_routes.json').read_text(encoding='utf-8'))
    cfg['presets'] = [p for p in cfg['presets'] if not p['id'].startswith('feb-')]
    cfg['routeFamilies'] = []
    seen = set()
    for family in source['families']:
        summary = {k: copy.deepcopy(family[k]) for k in ('id', 'title', 'desc', 'baseChoices', 'summitChoices', 'conditions')}
        summary['branchChoices'] = [{'id': b['id'], 'label': b['label']} for b in family['branches']]
        summary['variantIds'] = []
        for base, template in family['basePlans'].items():
            for summit in family['summitChoices']:
                for branch in family['branches']:
                    p = copy.deepcopy(template)
                    p['id'] = f"feb-{family['id']}-{base}-{summit['id']}-{branch['id']}"
                    if p['id'] in seen:
                        raise ValueError('Duplicate winter variant: ' + p['id'])
                    seen.add(p['id'])
                    p.update(familyId=family['id'], baseKey=base, summitKey=summit['id'], branchKey=branch['id'])
                    p['featured'] = all(p[k+'Key'] == family['default'][k] for k in ('base', 'summit', 'branch'))
                    if p['featured']:
                        summary['defaultPresetId'] = p['id']
                    p['daysPlan'][1] = copy.deepcopy(family['summits'][base][summit['id']])
                    for day in branch['byBase'][base]:
                        p['daysPlan'][day['day']-1] = copy.deepcopy(day)
                    if branch.get('staySegmentsByBase'):
                        p['staySegments'] = copy.deepcopy(branch['staySegmentsByBase'][base])
                    p['hotelCount'] = len({s['hotelKey'] for s in p['staySegments']})
                    p['hotelChanges'] = len(p['staySegments'])-1
                    p['transitTag'] = f"{p['hotelCount']}家酒店 · {len(p['staySegments'])}段住宿 · 换酒店{p['hotelChanges']}次"
                    p['stayPlan'] = ' → '.join(f"{s['base']}{s['nights']}晚（{s['checkIn'][5:]}至{s['checkOut'][5:]}）" for s in p['staySegments'])
                    base_label = next(x['label'] for x in family['baseChoices'] if x['id']==base)
                    p['name'] = f"{family['title']} · {base.title()} · {branch['label']} · {'First' if summit['id']=='first' else '少女峰'}"
                    p['badge'] = family['title']
                    p['branchLabel'] = branch['label']
                    p['baseLabel'] = base_label
                    p['summitLabel'] = summit['label']
                    p['spots'] = list(dict.fromkeys(sid for day in p['daysPlan'] for sid in day['stops']))
                    info = p['referenceInfo']
                    info['focuses'] = []
                    mountain_view = 'First的高山近景与悬崖步道' if summit['id']=='first' else '少女峰的高海拔冰川与雪原'
                    activity_view = {
                        'bern':'伯尔尼拱廊与河湾', 'blausee':'林间蓝湖短走', 'rest':'湖景酒店与SPA留白',
                        'rigi':'布吕尼希景观线、瑞吉湖群与冬季湖船', 'museum':'布吕尼希景观线、交通博物馆室内展陈',
                        'festival':'卢塞恩廊桥和可进入公共区域的街头节庆', 'bern-stay':'中段伯尔尼慢游，卢塞恩改苏黎世出发日游',
                        'castle':'GoldenPass、西庸城堡与沃韦老城', 'lausanne':'GoldenPass、洛桑老城与Ouchy，晴朗时可选拉沃短停',
                        'chaplin':'GoldenPass、卓别林故居/电影场景与沃韦'}[branch['id']]
                    info['scenes'] = ['图恩湖与酒店景观', mountain_view, '劳特布龙嫩谷地与温根村；米伦为替换', activity_view]
                    if family['id']=='lake-lucerne' and branch['id']=='bern-stay':
                        info['hotelIds'] = []
                        info['warning'] = '中段伯尔尼两晚已替换卢塞恩两晚，不再多加一家酒店。2/8周一多个馆闭馆；雪山与山村日仍从湖区往返。'
                    elif family['id']=='lake-riviera':
                        info['warning'] = '2/8周一奥林匹克博物馆闭馆；卓别林官方已列1/23–3/25每日10–17，但临行仍须复核。三条湖区分支各用完整一天，不全部叠加。'
                    elif family['id']=='lake-slow':
                        info['warning'] = '湖景与SPA优先的代价是进山更远；选择酒店时一起看站距和成人床位，不默认独立酒店有Bonvoy/Honors待遇。'
                    cfg['presets'].append(p)
                    summary['variantIds'].append(p['id'])
        if 'defaultPresetId' not in summary:
            raise ValueError('Family has no default: ' + family['id'])
        cfg['routeFamilies'].append(summary)
    if not 3 <= len(cfg['routeFamilies']) <= 4:
        raise ValueError('Keep three or four main route families')
    return cfg
